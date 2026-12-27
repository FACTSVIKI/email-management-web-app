import path from 'node:path'
import fs from 'node:fs'
import { PassThrough, type Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import type { ImapFlow } from 'imapflow'
import MailComposer from 'nodemailer/lib/mail-composer'
import type { FileItem, FilePage } from '../../shared/types.ts'
import { db, isDuplicate } from '../db/index.ts'
import { randomToken } from '../lib/crypto.ts'
import { badRequest, conflict, notFound } from '../lib/errors.ts'
import { dirs, inside, remove, safeName } from '../lib/files.ts'
import type { AccountRow } from '../mail/accounts.ts'
import { withClient, withFolder } from '../mail/imap.ts'
import { describeParts } from '../mail/structure.ts'
import { FILES_FOLDER, folderByRole } from '../mail/sync.ts'
import { cachedThumb, canThumb, makeThumb } from './thumbs.ts'
import type { FileQuery, LocalFile, Store } from './types.ts'

interface Row {
  id: number
  account_id: number
  parent_id: number | null
  is_folder: number
  name: string
  mime: string
  size: number
  message_id: string | null
  uid: number | null
  uid_validity: number | null
  part: string | null
  thumb: string | null
  created_at: Date
  updated_at: Date
}

type Place = { message_id: string; uid: number; uid_validity: number }

const PAGE = 60
/** Used until a mail server says how large a message it takes. Encoding adds about a third to a file. */
const DEFAULT_APPEND = 34 * 1024 * 1024
const TYPES: Record<NonNullable<FileQuery['type']>, string> = {
  image: "mime LIKE 'image/%'",
  pdf: "mime = 'application/pdf'",
  video: "mime LIKE 'video/%'",
  audio: "mime LIKE 'audio/%'",
  document: "(mime LIKE 'text/%' OR mime LIKE '%officedocument%' OR mime LIKE '%msword%' OR mime LIKE '%ms-excel%' OR mime LIKE '%ms-powerpoint%' OR mime LIKE '%opendocument%' OR mime = 'application/json' OR mime = 'application/rtf')",
}
const folderId = (id: string) => (id === 'root' ? null : Number(id))
const checkedAt = new Map<number, number>()
const refreshing = new Map<number, Promise<void>>()
/** Files being saved right now: their message may already be in the mailbox while their row is not in MySQL yet. */
const writing = new Set<string>()

/**
 * Keeps files inside the mailbox itself: each file is one message in a "File storage" folder, so it
 * uses the mailbox's own storage (Gmail's 15 GB, for example) and works with every provider.
 * MySQL holds the folder tree and names; the bytes live only in the mailbox.
 */
export class MailboxStore implements Store {
  constructor(private readonly account: AccountRow) {}

  private async row(id: string, folder?: boolean): Promise<Row> {
    const row = await db.one<Row>('SELECT * FROM stored_files WHERE id = ? AND account_id = ?', [Number(id) || 0, this.account.id])
    if (!row || (folder !== undefined && Boolean(row.is_folder) !== folder)) throw notFound(folder ? 'That folder' : 'That file')
    return row
  }

  private item = (row: Row): FileItem => ({
    id: String(row.id),
    name: row.name,
    mime: row.mime,
    size: row.size,
    isFolder: Boolean(row.is_folder),
    parentId: row.parent_id ? String(row.parent_id) : null,
    modifiedAt: row.updated_at.toISOString(),
    hasThumb: canThumb(row.mime),
    webLink: null,
    isGoogleDoc: false,
  })

  private async parent(id: string): Promise<number | null> {
    return id === 'root' ? null : (await this.row(id, true)).id
  }

  private async trail(id: number | null): Promise<{ id: string; name: string }[]> {
    const out: { id: string; name: string }[] = []
    for (let depth = 0; id && depth < 30; depth++) {
      const row: Row = await this.row(String(id), true)
      out.unshift({ id: String(row.id), name: row.name })
      id = row.parent_id
    }
    return out
  }

  async usage() {
    const { quota, limit } = await withClient(this.account, 'work', async (client) => {
      const answer = client.capabilities.has('QUOTA') ? await client.getQuota('INBOX').catch(() => false as const) : false
      return { quota: answer, limit: appendLimit(client) }
    })
    const storage = quota ? quota.storage : undefined
    return { used: storage?.usage ?? null, total: storage?.limit ?? null, maxFileSize: Math.floor((limit - 4096) / 1.37) }
  }

  async list(query: FileQuery): Promise<FilePage> {
    // Pick up files that were removed, or added from somewhere else, since the last look.
    if (!checkedAt.has(this.account.id)) await this.refresh()
    else if (Date.now() - checkedAt.get(this.account.id)! > 300_000) void this.refresh().catch(() => {})
    const where = ['account_id = ?']
    const params: unknown[] = [this.account.id]
    const parent = folderId(query.folder)
    const anywhere = Boolean(query.q || query.type)
    if (query.q) {
      where.push('name LIKE ?')
      params.push(`%${query.q.replace(/[\\%_]/g, '\\$&')}%`)
    }
    if (query.type) where.push(TYPES[query.type])
    if (!anywhere) {
      where.push('parent_id <=> ?')
      params.push(parent)
    }
    const order = { name: 'name', recent: 'updated_at DESC', size: 'size DESC' }[query.sort ?? 'name']
    const offset = Number(query.pageToken) || 0
    const [rows, trail] = await Promise.all([
      db.rows<Row>(`SELECT * FROM stored_files WHERE ${where.join(' AND ')} ORDER BY is_folder DESC, ${order}, id LIMIT ? OFFSET ?`, [...params, PAGE + 1, offset]),
      anywhere ? [] : this.trail(parent),
    ])
    return { items: rows.slice(0, PAGE).map(this.item), nextPageToken: rows.length > PAGE ? String(offset + PAGE) : null, trail }
  }

  async stat(id: string) {
    return this.item(await this.row(id))
  }

  /** Finds the message again if the server renumbered the folder or the file was moved around elsewhere. */
  private async locate(client: ImapFlow, row: Row): Promise<number> {
    const box = client.mailbox
    if (box && row.uid && row.uid_validity === Number(box.uidValidity) && (await client.fetchOne(String(row.uid), { uid: true }, { uid: true }))) return row.uid
    const found = ((await client.search({ header: { 'message-id': row.message_id ?? '' } }, { uid: true })) || []).at(-1)
    if (!found || !box) throw notFound('That file')
    await db.update('stored_files', { uid: found, uid_validity: Number(box.uidValidity) }, { id: row.id })
    return found
  }

  async read(id: string) {
    const row = await this.row(id, false)
    const out = new PassThrough()
    // The download holds the connection for as long as the reader takes, so it goes through a file first.
    const temporary = path.join(dirs.tmp, randomToken(12))
    await withFolder(
      this.account,
      'work',
      FILES_FOLDER,
      async (client) => {
        const found = await client.download(String(await this.locate(client, row)), row.part ?? '2', { uid: true, decodeText: false })
        if (!found.content) throw notFound('That file')
        await pipeline(found.content, fs.createWriteStream(temporary, { mode: 0o600 }))
      },
      { readOnly: true },
    )
    const { size } = await fs.promises.stat(temporary)
    void pipeline(fs.createReadStream(temporary), out).catch(() => {}).finally(() => remove(temporary))
    return { name: row.name, mime: row.mime, size, stream: out as Readable }
  }

  private async write<T>(file: LocalFile, parentId: number | null, record: (place: Place) => Promise<T>): Promise<T> {
    const messageId = `<${randomToken(18)}@files.${this.account.email.split('@')[1]}>`
    writing.add(messageId)
    try {
      return await record(await this.append(file, parentId, messageId))
    } finally {
      writing.delete(messageId)
    }
  }

  /** Writes the message that carries a file, and reports where the mail server put it. */
  private async append(file: LocalFile, parentId: number | null, messageId: string): Promise<Place> {
    const folder = (await this.trail(parentId)).map((f) => f.name).join('/')
    const raw = await new MailComposer({
      from: { name: 'File storage', address: this.account.email },
      to: this.account.email,
      subject: file.name,
      messageId,
      headers: { 'X-Stored-File': '1', 'X-Stored-Folder': { prepared: false, value: encodeURIComponent(folder) } },
      text: `This message holds the file "${file.name}". Deleting it deletes the file.`,
      attachments: [{ filename: file.name, path: file.path, contentType: file.mime }],
    })
      .compile()
      .build()
    return withClient(
      this.account,
      'work',
      async (client) => {
        const limit = appendLimit(client)
        if (raw.length > limit) throw badRequest(`${file.name} is too large to keep in this mailbox. The limit is ${Math.floor(limit / 1.37 / 1024 / 1024)} MB per file.`)
        if (!(await client.list({ listOnly: true })).some((f) => f.path === FILES_FOLDER)) await client.mailboxCreate(FILES_FOLDER)
        const saved = await client.append(FILES_FOLDER, raw, ['\\Seen'])
        if (saved && saved.uid && saved.uidValidity) return { message_id: messageId, uid: saved.uid, uid_validity: Number(saved.uidValidity) }
        const lock = await client.getMailboxLock(FILES_FOLDER, { readOnly: true })
        try {
          const uid = ((await client.search({ header: { 'message-id': messageId } }, { uid: true })) || []).at(-1)
          if (!uid || !client.mailbox) throw conflict('The mail server did not confirm that the file was saved. Try again.')
          return { message_id: messageId, uid, uid_validity: Number(client.mailbox.uidValidity) }
        } finally {
          lock.release()
        }
      },
      { retry: false },
    )
  }

  private async thumbFor(file: LocalFile): Promise<string | null> {
    if (!canThumb(file.mime)) return null
    const data = await makeThumb(file.path)
    if (!data) return null
    const name = `m${randomToken(15)}`
    await fs.promises.writeFile(inside(dirs.thumbs, `${name}.webp`), data, { mode: 0o600 })
    return name
  }

  async create(file: LocalFile, parentId: string) {
    const parent = await this.parent(parentId)
    const thumb = await this.thumbFor(file)
    const id = await this.write(file, parent, (place) => db.insert('stored_files', { account_id: this.account.id, parent_id: parent, name: safeName(file.name), mime: file.mime, size: file.size, part: '2', thumb, ...place }))
    return this.stat(String(id))
  }

  /** Mail cannot be edited in place: the new version is written first, and only then the old one is let go. */
  async replace(id: string, file: LocalFile) {
    const row = await this.row(id, false)
    const thumb = await this.thumbFor(file)
    await this.write({ ...file, name: row.name }, row.parent_id, (place) => db.update('stored_files', { ...place, part: '2', size: file.size, mime: file.mime, thumb, updated_at: new Date() }, { id: row.id }))
    await this.discard([row]).catch(() => {})
    return this.stat(id)
  }

  async update(id: string, change: { name?: string; parentId?: string }) {
    const row = await this.row(id)
    const parent = change.parentId === undefined ? undefined : await this.parent(change.parentId)
    if (row.is_folder && parent) {
      if (parent === row.id || (await this.trail(parent)).some((f) => f.id === String(row.id))) throw badRequest('A folder can’t be moved into itself.')
    }
    await db.run('UPDATE stored_files SET name = ?, parent_id = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?', [change.name ? safeName(change.name) : row.name, parent === undefined ? row.parent_id : parent, row.id])
    return this.stat(id)
  }

  async createFolder(name: string, parentId: string) {
    const id = await db.insert('stored_files', { account_id: this.account.id, parent_id: await this.parent(parentId), is_folder: true, name: safeName(name, 'New folder') })
    return this.stat(String(id))
  }

  /** Moves the messages to the mailbox's own bin, where the provider clears them out later. */
  private async discard(rows: Row[]): Promise<void> {
    const files = rows.filter((r) => !r.is_folder)
    if (files.length) {
      const bin = await folderByRole(this.account, 'trash')
      await withFolder(this.account, 'work', FILES_FOLDER, async (client) => {
        const uids: number[] = []
        for (const row of files) {
          const uid = await this.locate(client, { ...row }).catch(() => null)
          if (uid) uids.push(uid)
        }
        if (!uids.length) return
        if (bin) await client.messageMove(uids, bin.path, { uid: true })
        else await client.messageDelete(uids, { uid: true })
      })
    }
    for (const row of files) if (row.thumb) await remove(inside(dirs.thumbs, `${row.thumb}.webp`))
  }

  async trash(id: string) {
    const row = await this.row(id)
    const all = [row]
    for (let level = [row.id]; row.is_folder && level.length; ) {
      const children = await db.rows<Row>('SELECT * FROM stored_files WHERE parent_id IN (?)', [level])
      all.push(...children)
      level = children.filter((c) => c.is_folder).map((c) => c.id)
    }
    await this.discard(all)
    await db.run('DELETE FROM stored_files WHERE id = ?', [row.id])
  }

  async thumb(id: string) {
    const row = await this.row(id, false)
    if (!canThumb(row.mime)) return null
    const name = row.thumb ?? `f${row.id}-${row.updated_at.getTime()}`
    const data = await cachedThumb(name, async () => (row.size > 25 * 1024 * 1024 ? null : makeThumb(await buffer((await this.read(id)).stream))))
    return data && { mime: 'image/webp', data }
  }

  /** Compares the list here with the messages that are really in the folder. */
  refresh(): Promise<void> {
    const running = refreshing.get(this.account.id) ?? this.compare().finally(() => refreshing.delete(this.account.id))
    refreshing.set(this.account.id, running)
    return running
  }

  private async compare(): Promise<void> {
    const before = await db.rows<Row>('SELECT id, message_id FROM stored_files WHERE account_id = ? AND is_folder = 0', [this.account.id])
    const present = await withClient(this.account, 'work', async (client) => {
      if (!(await client.list({ listOnly: true })).some((f) => f.path === FILES_FOLDER)) return []
      const lock = await client.getMailboxLock(FILES_FOLDER, { readOnly: true })
      try {
        if (!client.mailbox || !client.mailbox.exists) return []
        const validity = Number(client.mailbox.uidValidity)
        const messages = await client.fetchAll('1:*', { uid: true, envelope: true, internalDate: true, bodyStructure: true, headers: ['x-stored-folder'] })
        return messages.map((m) => ({ message: m, validity, folder: m.headers?.toString('latin1').match(/^x-stored-folder:\s*(\S+)/im)?.[1] ?? '' }))
      } finally {
        lock.release()
      }
    })
    const known = new Set(writing)
    checkedAt.set(this.account.id, Date.now())
    const there = new Set(present.map((p) => p.message.envelope?.messageId ?? ''))
    const gone = before.filter((r) => !there.has(r.message_id ?? ''))
    // Matching the message as well spares a file that was saved again, as a new message, while this was reading.
    if (gone.length) await db.run('DELETE FROM stored_files WHERE id IN (?) AND message_id IN (?)', [gone.map((r) => r.id), gone.map((r) => r.message_id)])
    for (const { message_id } of await db.rows<Row>('SELECT message_id FROM stored_files WHERE account_id = ? AND is_folder = 0', [this.account.id])) known.add(message_id!)
    for (const { message, validity, folder } of present) {
      const messageId = message.envelope?.messageId
      if (!messageId || known.has(messageId)) continue
      const file = describeParts(message.bodyStructure).files[0]
      if (!file) continue
      const when = new Date(message.internalDate ?? Date.now())
      try {
        await db.insert('stored_files', {
          account_id: this.account.id, parent_id: await this.folderNamed(folder), name: safeName(message.envelope?.subject || file.name), mime: file.mime, size: file.size,
          message_id: messageId, uid: message.uid, uid_validity: validity, part: file.part, created_at: when, updated_at: when,
        })
      } catch (error) {
        if (!isDuplicate(error)) throw error
      }
    }
  }

  private async folderNamed(names: string): Promise<number | null> {
    let parent: number | null = null
    for (const name of names.split('%2F').map(readable).filter(Boolean).slice(0, 20)) {
      const found: number | null = await db.value('SELECT id FROM stored_files WHERE account_id = ? AND is_folder = 1 AND parent_id <=> ? AND name = ?', [this.account.id, parent, name])
      parent = found ?? (await db.insert('stored_files', { account_id: this.account.id, parent_id: parent, is_folder: true, name: safeName(name) }))
    }
    return parent
  }
}

const readable = (value: string) => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function appendLimit(client: ImapFlow): number {
  const stated = client.capabilities.get('APPENDLIMIT')
  return typeof stated === 'number' && stated > 0 ? Math.min(stated, 60 * 1024 * 1024) : DEFAULT_APPEND
}
