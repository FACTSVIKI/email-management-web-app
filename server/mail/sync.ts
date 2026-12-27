import type { FetchMessageObject, FetchQueryObject, ImapFlow, ListResponse } from 'imapflow'
import { db, sizeOf, toJson } from '../db/index.ts'
import { sha256 } from '../lib/crypto.ts'
import { publish } from '../lib/events.ts'
import { cut } from '../lib/text.ts'
import type { Folder, FolderRole } from '../../shared/types.ts'
import type { AccountRow } from './accounts.ts'
import { withClient, withFolder, type Lane } from './imap.ts'
import { describeParts, passedChecks, snippetFrom, toAddresses, type Parts, type TextPart } from './structure.ts'

/** Where files are kept for people who store them in their mailbox. Hidden from the folder list. */
export const FILES_FOLDER = 'File storage'
const BATCH = 80

export interface FolderRow {
  id: number
  account_id: number
  path: string
  name: string
  parent_path: string
  role: FolderRole | null
  selectable: number
  uid_validity: number | null
  oldest_uid: number | null
  newest_uid: number | null
  total: number
  unread: number
  backfilled: number
  synced_at: Date | null
}

export const toFolder = (row: FolderRow): Folder => ({ id: row.id, accountId: row.account_id, path: row.path, name: row.name, parentPath: row.parent_path, role: row.role, selectable: Boolean(row.selectable), total: row.total, unread: row.unread })
export const folderOf = (id: number) => db.one<FolderRow>('SELECT * FROM folders WHERE id = ?', [id])

const ROLES: Record<string, FolderRole> = { '\\Inbox': 'inbox', '\\Sent': 'sent', '\\Drafts': 'drafts', '\\Trash': 'trash', '\\Junk': 'spam', '\\Archive': 'archive', '\\All': 'all', '\\Flagged': 'starred' }

/* ---------- Folders ---------- */

const inFlight = new Map<string, Promise<unknown>>()
/** Requests for the same thing at the same time share one trip to the mail server. */
function shared<T>(key: string, work: () => Promise<T>): Promise<T> {
  const running = inFlight.get(key) as Promise<T> | undefined
  if (running) return running
  const promise = work().finally(() => inFlight.delete(key))
  inFlight.set(key, promise)
  return promise
}

export const syncFolders = (account: AccountRow, lane: Lane = 'work'): Promise<FolderRow[]> => shared(`folders:${account.id}`, () => readFolders(account, lane))

async function readFolders(account: AccountRow, lane: Lane): Promise<FolderRow[]> {
  const list = await withClient(account, lane, (client) => client.list({ statusQuery: { messages: true, unseen: true } }))
  const taken = new Set<FolderRole>()
  const roleOf = (item: ListResponse): FolderRole | null => {
    const role = item.path.toUpperCase() === 'INBOX' ? 'inbox' : item.specialUse ? ROLES[item.specialUse] : undefined
    if (!role || taken.has(role)) return null
    taken.add(role)
    return role
  }
  // Folders the server itself labels come before ones recognized only by their name.
  const ranked = [...list].sort((a, b) => Number(b.specialUseSource === 'extension') - Number(a.specialUseSource === 'extension'))
  const roles = new Map(ranked.map((item) => [item.path, roleOf(item)]))
  const seen: string[] = []
  for (const item of list) {
    // Folders nested so deep that their path does not fit are left out, instead of keeping all others away.
    if (item.path === FILES_FOLDER || item.path.length > 500) continue
    const hash = sha256(item.path)
    seen.push(hash)
    const selectable = !item.flags.has('\\Noselect') && !item.flags.has('\\NonExistent')
    await db.run(
      `INSERT INTO folders (account_id, path, path_hash, name, parent_path, role, selectable, total, unread) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), parent_path = VALUES(parent_path), role = VALUES(role), selectable = VALUES(selectable), total = VALUES(total), unread = VALUES(unread)`,
      [account.id, item.path, hash, item.path.toUpperCase() === 'INBOX' ? 'Inbox' : cut(item.name, 255), item.parentPath ?? '', roles.get(item.path) ?? null, selectable ? 1 : 0, item.status?.messages ?? 0, item.status?.unseen ?? 0],
    )
  }
  if (seen.length) await db.run('DELETE FROM folders WHERE account_id = ? AND path_hash NOT IN (?)', [account.id, seen])
  await db.run('UPDATE mail_accounts SET last_sync_at = UTC_TIMESTAMP(3) WHERE id = ?', [account.id])
  return listFolders(account.id)
}

export const listFolders = (accountId: number) => db.rows<FolderRow>('SELECT * FROM folders WHERE account_id = ? ORDER BY path', [accountId])

export async function foldersOf(account: AccountRow): Promise<FolderRow[]> {
  const known = await listFolders(account.id)
  return known.length ? known : syncFolders(account)
}

export async function folderByRole(account: AccountRow, role: FolderRole): Promise<FolderRow | null> {
  return (await foldersOf(account)).find((f) => f.role === role) ?? null
}

/* ---------- Messages ---------- */

const DETAILS: FetchQueryObject = { uid: true, flags: true, envelope: true, internalDate: true, size: true, bodyStructure: true, headers: ['authentication-results'] }

async function readSnippets(client: ImapFlow, found: { uid: number; parts: Parts }[]): Promise<Map<number, string>> {
  const snippets = new Map<number, string>()
  // Messages with the same outline are asked for together, so a page of mail takes a handful of requests.
  const groups = new Map<string, { part: TextPart; html: boolean; uids: Map<number, TextPart> }>()
  for (const { uid, parts } of found) {
    const segment = parts.segments[0]
    const part = segment?.text?.size ? segment.text : segment?.html
    if (!part) continue
    const html = part === segment?.html
    const key = `${part.part}:${html}`
    const group = groups.get(key) ?? { part, html, uids: new Map() }
    group.uids.set(uid, part)
    groups.set(key, group)
  }
  for (const { part, html, uids } of groups.values()) {
    const messages = await client.fetchAll([...uids.keys()], { uid: true, bodyParts: [{ key: part.part, start: 0, maxLength: html ? 16_384 : 1_200 }] }, { uid: true })
    for (const message of messages) {
      const data = message.bodyParts && [...message.bodyParts.values()][0]
      if (data) snippets.set(message.uid, snippetFrom(data, uids.get(message.uid) ?? part, html))
    }
  }
  return snippets
}

const COLUMNS = ['account_id', 'folder_id', 'uid', 'message_id', 'subject', 'from_name', 'from_email', 'recipients', 'date', 'size', 'seen', 'flagged', 'answered', 'has_attachments', 'authenticated', 'snippet', 'parts'] as const
type MessageValues = Record<(typeof COLUMNS)[number], unknown>
const NOBODY = toJson({ to: [], cc: [], bcc: [], replyTo: [], inReplyTo: null })

/** Saves messages together. If MySQL refuses one of them, it goes in with less, so that the others arrive in any case. */
async function save(rows: MessageValues[]): Promise<void> {
  try {
    await db.run(
      `INSERT INTO messages (${COLUMNS.join(', ')}) VALUES ? ON DUPLICATE KEY UPDATE seen = VALUES(seen), flagged = VALUES(flagged), answered = VALUES(answered), snippet = VALUES(snippet), parts = VALUES(parts), authenticated = VALUES(authenticated)`,
      [rows.map((row) => COLUMNS.map((column) => row[column]))],
    )
  } catch (error) {
    const { code = '' } = error as { code?: string }
    // A lost connection, a lock or a mailbox that was just deleted has nothing to do with the messages.
    if (!/^(ER_|too_large)/.test(code) || /^ER_(LOCK|NO_REFERENCED_ROW|QUERY_INTERRUPTED|SERVER_SHUTDOWN)/.test(code)) throw error
    if (rows.length > 1) for (const row of rows) await save([row])
    else if (rows[0]!.recipients !== NOBODY) await save([{ ...rows[0]!, recipients: NOBODY }])
    else console.error(`Message ${rows[0]!.uid} in folder ${rows[0]!.folder_id} could not be saved:`, (error as Error).message)
  }
}

async function store(client: ImapFlow, account: AccountRow, folder: FolderRow, messages: FetchMessageObject[]): Promise<void> {
  if (!messages.length) return
  const described = messages.map((message) => {
    let parts: Parts = { segments: [], files: [] }
    try {
      parts = describeParts(message.bodyStructure)
    } catch (error) {
      // One message with a broken outline must not keep the others from arriving.
      console.error(`The outline of message ${message.uid} in mailbox ${account.id} could not be read:`, error)
    }
    return { message, uid: message.uid, parts }
  })
  const snippets = await readSnippets(client, described).catch(() => new Map<number, string>())
  let group: MessageValues[] = [], size = 0
  for (const { message, parts } of described) {
    const envelope = message.envelope ?? {}
    const from = toAddresses(envelope.from)[0] ?? toAddresses(envelope.sender)[0] ?? { name: '', email: '' }
    const arrived = new Date(message.internalDate ?? envelope.date ?? Date.now())
    const row: MessageValues = {
      account_id: account.id, folder_id: folder.id, uid: message.uid, message_id: envelope.messageId?.slice(0, 500) ?? null,
      subject: cut((envelope.subject ?? '').slice(0, 10_000).replace(/\s+/g, ' ').trim(), 1000), from_name: from.name, from_email: from.email,
      recipients: toJson({ to: toAddresses(envelope.to), cc: toAddresses(envelope.cc), bcc: toAddresses(envelope.bcc), replyTo: toAddresses(envelope.replyTo), inReplyTo: envelope.inReplyTo?.slice(0, 1000) ?? null }),
      date: Number.isNaN(arrived.getTime()) ? new Date() : arrived, size: message.size ?? 0,
      seen: message.flags?.has('\\Seen') ? 1 : 0, flagged: message.flags?.has('\\Flagged') ? 1 : 0, answered: message.flags?.has('\\Answered') ? 1 : 0,
      has_attachments: parts.files.some((f) => !(f.inline && f.cid)) ? 1 : 0, authenticated: passedChecks(message, account.provider, from.email) ? 1 : 0, snippet: snippets.get(message.uid) ?? '', parts: toJson(parts),
    }
    // A few hundred kilobytes at once, which even a MySQL server with small limits accepts.
    const more = sizeOf(Object.values(row))
    if (group.length && size + more > 300_000) {
      await save(group)
      group = []
      size = 0
    }
    group.push(row)
    size += more
  }
  await save(group)
}

/** Changes made here a moment ago, which an older answer from the server must not undo. */
const justChanged = new Map<number, number>()
export function markChanged(ids: number[]): void {
  const now = Date.now()
  for (const id of ids) justChanged.set(id, now)
  if (justChanged.size > 5000) for (const [id, at] of justChanged) if (now - at > 20_000) justChanged.delete(id)
}

async function refreshFlags(client: ImapFlow, folder: FolderRow): Promise<boolean> {
  const cached = await db.rows<{ id: number; uid: number; seen: number; flagged: number; answered: number }>('SELECT id, uid, seen, flagged, answered FROM messages WHERE folder_id = ? ORDER BY uid DESC LIMIT 2000', [folder.id])
  if (!cached.length) return false
  // Search results can sit far below the pages loaded so far; those are asked for one by one.
  const loaded = cached.filter((row) => row.uid >= (folder.oldest_uid ?? 0))
  const scattered = cached.filter((row) => row.uid < (folder.oldest_uid ?? 0))
  const range = [...(loaded.length ? [`${loaded.at(-1)!.uid}:${loaded[0]!.uid}`] : []), ...scattered.map((row) => row.uid)].join(',')
  const current = new Map((await client.fetchAll(range, { uid: true, flags: true }, { uid: true })).map((m) => [m.uid, m.flags ?? new Set<string>()]))
  const gone: number[] = []
  const changes = new Map<string, number[]>()
  const now = Date.now()
  for (const row of cached) {
    const flags = current.get(row.uid)
    if (!flags) gone.push(row.id)
    else if (now - (justChanged.get(row.id) ?? 0) > 15_000) {
      const next = [flags.has('\\Seen'), flags.has('\\Flagged'), flags.has('\\Answered')].map(Number)
      if (next[0] !== row.seen || next[1] !== row.flagged || next[2] !== row.answered) {
        const key = next.join()
        changes.set(key, [...(changes.get(key) ?? []), row.id])
      }
    }
  }
  if (gone.length) await db.run('DELETE FROM messages WHERE folder_id = ? AND id IN (?)', [folder.id, gone])
  for (const [key, ids] of changes) await db.run('UPDATE messages SET seen = ?, flagged = ?, answered = ? WHERE id IN (?)', [...key.split(',').map(Number), ids])
  return gone.length + changes.size > 0
}

export const syncFolder = (account: AccountRow, folderId: number, lane: Lane = 'work'): Promise<void> => shared(`folder:${folderId}`, () => readFolder(account, folderId, lane))

/** Brings the stored copy of a folder up to date: new messages, changed flags, removed messages. */
async function readFolder(account: AccountRow, folderId: number, lane: Lane): Promise<void> {
  const start = await folderOf(folderId)
  if (!start?.selectable) return
  let fresh: number[] = []
  let first = false
  const changed = await withFolder(
    account,
    lane,
    start.path,
    async (client) => {
      const box = client.mailbox
      if (!box) return false
      let folder = start
      const validity = Number(box.uidValidity)
      if (folder.uid_validity !== null && folder.uid_validity !== validity) {
        // The server renumbered the folder, so nothing stored about it can be matched any more.
        await db.run('DELETE FROM messages WHERE folder_id = ?', [folder.id])
        folder = { ...folder, oldest_uid: null, newest_uid: null, backfilled: 0 }
      }
      first = folder.newest_uid === null
      let moved = false
      let { oldest_uid: oldest, newest_uid: newest, backfilled } = folder

      if (box.exists > 0) {
        // Far behind (weeks away, say): start again from the newest page instead of downloading everything between.
        const behind = newest !== null ? ((await client.search({ uid: `${newest + 1}:*` }, { uid: true })) || []).filter((uid) => uid > newest!) : []
        if (newest === null || behind.length > 600) {
          const messages = await client.fetchAll(`${Math.max(1, box.exists - BATCH + 1)}:*`, DETAILS)
          await store(client, account, folder, messages)
          if (messages.length) {
            oldest = Math.min(...messages.map((m) => m.uid))
            newest = Math.max(...messages.map((m) => m.uid))
            backfilled = messages.length >= box.exists ? 1 : 0
            moved = true
          }
        } else if (behind.length) {
          for (let i = 0; i < behind.length; i += BATCH) await store(client, account, folder, await client.fetchAll(behind.slice(i, i + BATCH), DETAILS, { uid: true }))
          fresh = behind
          newest = Math.max(newest, ...behind)
          moved = true
        }
      } else {
        backfilled = 1
        oldest ??= 0
        newest ??= 0
      }
      const flags = first ? false : await refreshFlags(client, folder)
      const unread = ((await client.search({ seen: false }, { uid: true })) || []).length
      const counters = folder.total !== box.exists || folder.unread !== unread
      await db.update('folders', { uid_validity: validity, oldest_uid: oldest, newest_uid: newest, backfilled, total: box.exists, unread, synced_at: new Date() }, { id: folder.id })
      return moved || flags || counters
    },
    { readOnly: true },
  )
  if (!changed) return
  publish(account.user_id, { type: 'mail.changed', accountId: account.id, folderId })
  if (fresh.length && !first && start.role === 'inbox') {
    const news = await db.rows<{ id: number; from_name: string; from_email: string; subject: string }>('SELECT id, from_name, from_email, subject FROM messages WHERE folder_id = ? AND uid IN (?) AND seen = 0 ORDER BY uid DESC LIMIT 5', [folderId, fresh])
    if (news.length) publish(account.user_id, { type: 'mail.new', accountId: account.id, folderId, messages: news.map((m) => ({ id: m.id, from: m.from_name || m.from_email, subject: m.subject })) })
  }
}

/** Fetches the next older page of a folder, when someone scrolls past what is stored. */
export const loadOlder = (account: AccountRow, folderId: number, count = BATCH): Promise<void> =>
  shared(`older:${folderId}`, async () => {
    const folder = await folderOf(folderId)
    if (!folder || folder.backfilled || folder.oldest_uid === null) return
    await withFolder(
      account,
      'work',
      folder.path,
      async (client) => {
        const older = ((await client.search({ uid: `1:${folder.oldest_uid! - 1}` }, { uid: true })) || []).filter((uid) => uid < folder.oldest_uid!)
        const page = older.slice(-count)
        if (page.length) await store(client, account, folder, await client.fetchAll(page, DETAILS, { uid: true }))
        await db.update('folders', { oldest_uid: page[0] ?? folder.oldest_uid, backfilled: older.length <= count }, { id: folder.id })
      },
      { readOnly: true },
    )
  })

/** Makes sure particular messages are stored, for results that lie outside the pages loaded so far. */
export async function ensureStored(client: ImapFlow, account: AccountRow, folder: FolderRow, uids: number[]): Promise<void> {
  if (!uids.length) return
  const have = new Set((await db.rows<{ uid: number }>('SELECT uid FROM messages WHERE folder_id = ? AND uid IN (?)', [folder.id, uids])).map((r) => r.uid))
  const missing = uids.filter((uid) => !have.has(uid))
  for (let i = 0; i < missing.length; i += BATCH) await store(client, account, folder, await client.fetchAll(missing.slice(i, i + BATCH), DETAILS, { uid: true }))
}
