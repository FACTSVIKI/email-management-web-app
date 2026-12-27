import type { SearchObject } from 'imapflow'
import { db, json, type Row } from '../db/index.ts'
import { AppError, notFound } from '../lib/errors.ts'
import type { Address, FolderRole, MessageListItem, MessagePage } from '../../shared/types.ts'
import { listAccounts, type AccountRow } from './accounts.ts'
import { withFolder } from './imap.ts'
import { ensureStored, folderByRole, folderOf, foldersOf, loadOlder, syncFolder, syncFolders, type FolderRow } from './sync.ts'

export interface MessageRow {
  id: number
  account_id: number
  folder_id: number
  uid: number
  message_id: string | null
  subject: string
  from_name: string
  from_email: string
  recipients: unknown
  date: Date
  size: number
  seen: number
  flagged: number
  answered: number
  has_attachments: number
  authenticated: number
  snippet: string
  parts: unknown
  account_email: string
  folder_role: FolderRole | null
}

export interface Recipients { to: Address[]; cc: Address[]; bcc: Address[]; replyTo: Address[]; inReplyTo: string | null }
export const recipientsOf = (row: Pick<MessageRow, 'recipients'>): Recipients => ({ to: [], cc: [], bcc: [], replyTo: [], inReplyTo: null, ...json<Partial<Recipients>>(row.recipients, {}) })

const SELECT = `SELECT m.*, a.email AS account_email, f.role AS folder_role
  FROM messages m JOIN folders f ON f.id = m.folder_id JOIN mail_accounts a ON a.id = m.account_id`

/** Files kept in a mailbox are messages too. In Gmail's "All Mail" and in searches they would pass for mail; in the bin they may be looked for. */
const NOT_A_FILE = "NOT (COALESCE(m.message_id, '') LIKE '%@files.%' AND m.from_name = 'File storage' AND m.from_email = a.email AND COALESCE(f.role, '') <> 'trash')"

export async function getMessage(userId: number, id: number): Promise<MessageRow> {
  const row = await db.one<MessageRow>(`${SELECT} WHERE m.id = ? AND a.user_id = ?`, [id, userId])
  if (!row) throw notFound('That message')
  return row
}
export const getMessages = (userId: number, ids: number[]) => db.rows<MessageRow>(`${SELECT} WHERE m.id IN (?) AND a.user_id = ?`, [ids, userId])

/**
 * Decides which messages may show the blue tick next to their sender. A matching From address is not
 * enough, since anyone can type one: the receiving service must have authenticated the message, or it
 * must be one this app sent itself for that verified mailbox, to this recipient, at that time.
 */
export async function verifiedSenders(rows: MessageRow[]): Promise<Set<number>> {
  const out = new Set<number>()
  const senders = [...new Set(rows.map((r) => r.from_email).filter(Boolean))]
  if (!senders.length) return out
  const verified = new Set((await db.rows<{ email: string }>('SELECT DISTINCT email FROM mail_accounts WHERE verified_at IS NOT NULL AND email IN (?)', [senders])).map((r) => r.email))
  const unsure: MessageRow[] = []
  for (const row of rows) {
    if (!verified.has(row.from_email)) continue
    if (row.authenticated || (row.folder_role === 'sent' && row.from_email === row.account_email)) out.add(row.id)
    else if (row.message_id) unsure.push(row)
  }
  if (!unsure.length) return out
  const sent = await db.rows<{ message_id: string; from_email: string; recipients: unknown; sent_at: Date }>('SELECT message_id, from_email, recipients, sent_at FROM sent_messages WHERE message_id IN (?)', [unsure.map((r) => r.message_id)])
  for (const row of unsure)
    if (sent.some((s) => s.message_id === row.message_id && s.from_email === row.from_email && json<string[]>(s.recipients, []).includes(row.account_email) && Math.abs(s.sent_at.getTime() - row.date.getTime()) < 86_400_000)) out.add(row.id)
  return out
}

export function toListItem(row: MessageRow, verified: Set<number>): MessageListItem {
  return {
    id: row.id,
    accountId: row.account_id,
    folderId: row.folder_id,
    subject: row.subject,
    from: { name: row.from_name, email: row.from_email },
    fromVerified: verified.has(row.id),
    to: recipientsOf(row).to,
    date: row.date.toISOString(),
    snippet: row.snippet,
    seen: Boolean(row.seen),
    flagged: Boolean(row.flagged),
    answered: Boolean(row.answered),
    hasAttachments: Boolean(row.has_attachments),
  }
}

export interface ListQuery {
  accountId?: number
  folderId?: number
  role?: FolderRole
  filter?: 'unread' | 'starred'
  q?: string
  cursor?: string
  limit: number
}

const SEARCH_CAP = 200

/** Folders worth searching: everything in Gmail's "All Mail", or the folders that hold real mail elsewhere. */
async function searchable(account: AccountRow, only?: FolderRow | null): Promise<FolderRow[]> {
  if (only) return [only]
  const folders = (await foldersOf(account)).filter((f) => f.selectable)
  const all = folders.find((f) => f.role === 'all')
  if (all) return [all]
  const rank = (f: FolderRow) => ['inbox', 'archive', 'sent'].indexOf(f.role ?? '')
  return folders.filter((f) => f.role === null || rank(f) >= 0).sort((a, b) => (rank(b) >= 0 ? 1 : 0) - (rank(a) >= 0 ? 1 : 0) || rank(a) - rank(b)).slice(0, 10)
}

/** Asks the mail server which messages match, and stores the ones not seen here before. */
async function findOnServer(account: AccountRow, folder: FolderRow, query: SearchObject, gmail?: string): Promise<number[]> {
  return withFolder(
    account,
    'work',
    folder.path,
    async (client) => {
      const search = gmail && client.capabilities.has('X-GM-EXT-1') ? { gmraw: gmail } : query
      const uids = ((await client.search(search, { uid: true })) || []).slice(-SEARCH_CAP)
      await ensureStored(client, account, folder, uids)
      return uids
    },
    { readOnly: true },
  )
}

type Problem = MessagePage['problems'][number]
async function perAccount<T>(accounts: AccountRow[], problems: Problem[], work: (account: AccountRow) => Promise<T>): Promise<T[]> {
  const results = await Promise.allSettled(accounts.map(work))
  return results.flatMap((result, i) => {
    if (result.status === 'fulfilled') return [result.value]
    if (!(result.reason instanceof AppError)) console.error(`Mail listing failed for mailbox ${accounts[i]!.id}:`, result.reason)
    problems.push({ accountId: accounts[i]!.id, message: result.reason instanceof AppError ? result.reason.message : 'This mailbox could not be read just now.' })
    return []
  })
}

export async function listMessages(userId: number, query: ListQuery): Promise<MessagePage> {
  const accounts = (await listAccounts(userId)).filter((a) => !query.accountId || a.id === query.accountId)
  if (query.accountId && !accounts.length) throw notFound('That mailbox')
  const only = query.folderId ? await folderOf(query.folderId) : null
  if (query.folderId && (!only || !accounts.some((a) => a.id === only.account_id))) throw notFound('That folder')
  const scope = only ? accounts.filter((a) => a.id === only.account_id) : accounts
  const problems: Problem[] = []
  const where: string[] = []
  const params: unknown[] = []
  const first = !query.cursor
  let cursor: { date: Date; id: number } | null = null
  if (query.cursor) {
    const [time, id] = query.cursor.split('_').map(Number)
    if (!time || !id) throw notFound('That page')
    cursor = { date: new Date(time), id }
  }

  const role = query.role ?? 'inbox'
  if (query.q || query.filter || (!only && role === 'starred')) {
    // Answers come from the mail server itself, so they cover messages that were never loaded here.
    const conditions = await perAccount(scope, problems, async (account) => {
      const starred = query.filter === 'starred' || (!only && role === 'starred' && !query.filter)
      let folders: FolderRow[]
      if (query.q) folders = await searchable(account, only)
      else if (only) folders = [only]
      else if (starred && !query.role) folders = await searchable(account)
      else if (starred && role === 'starred') folders = [(await folderByRole(account, 'starred')) ?? (await searchable(account))].flat()
      else folders = [await folderByRole(account, role)].filter((f) => f !== null)
      const found: { folder: FolderRow; uids: number[] }[] = []
      for (const folder of folders) {
        if (query.q) {
          const uids = first || !folder.newest_uid ? await findOnServer(account, folder, { text: query.q }, query.q) : await storedMatches(account, folder, query.q)
          found.push({ folder, uids })
        } else {
          if (first) await findOnServer(account, folder, starred ? { flagged: true } : { seen: false })
          found.push({ folder, uids: [] })
        }
      }
      return found
    })
    const clauses: string[] = []
    for (const { folder, uids } of conditions.flat()) {
      if (query.q) {
        if (!uids.length) continue
        clauses.push('(m.folder_id = ? AND m.uid IN (?))')
        params.push(folder.id, uids)
      } else {
        clauses.push('m.folder_id = ?')
        params.push(folder.id)
      }
    }
    if (!clauses.length) return { items: [], nextCursor: null, problems }
    where.push(`(${clauses.join(' OR ')})`)
    if (!query.q) where.push(query.filter === 'unread' ? 'm.seen = 0' : 'm.flagged = 1')
  } else {
    const folders = await perAccount(scope, problems, async (account) => {
      const folder = only ?? (await folderByRole(account, role))
      if (!folder) return null
      if (folder.newest_uid === null) await syncFolder(account, folder.id)
      else if (first && Date.now() - (folder.synced_at?.getTime() ?? 0) > 20_000) void syncFolder(account, folder.id).catch(() => {})
      const current = await folderOf(folder.id)
      if (!current) return null
      if (!current.backfilled) {
        // Merging mailboxes by date only works if each one has a full page below this point.
        const below = await db.value(
          `SELECT COUNT(*) FROM (SELECT id FROM messages WHERE folder_id = ? AND uid >= ? ${cursor ? 'AND (date < ? OR (date = ? AND id < ?))' : ''} LIMIT ?) page`,
          [current.id, current.oldest_uid ?? 0, ...(cursor ? [cursor.date, cursor.date, cursor.id] : []), query.limit + 1],
        )
        if ((below ?? 0) <= query.limit) await loadOlder(account, current.id)
      }
      return folderOf(folder.id)
    })
    const usable = folders.filter((f) => f !== null)
    if (!usable.length) return { items: [], nextCursor: null, problems }
    where.push(`(${usable.map(() => '(m.folder_id = ? AND m.uid >= ?)').join(' OR ')})`)
    params.push(...usable.flatMap((f) => [f.id, f.oldest_uid ?? 0]))
  }

  if (cursor) {
    where.push('(m.date < ? OR (m.date = ? AND m.id < ?))')
    params.push(cursor.date, cursor.date, cursor.id)
  }
  where.push(NOT_A_FILE)
  const rows = await db.rows<MessageRow>(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY m.date DESC, m.id DESC LIMIT ?`, [...params, query.limit + 1])
  const page = rows.slice(0, query.limit)
  const verified = await verifiedSenders(page)
  const last = page.at(-1)
  return { items: page.map((row) => toListItem(row, verified)), nextCursor: rows.length > query.limit && last ? `${last.date.getTime()}_${last.id}` : null, problems }
}

/** Later pages of a search ask the server again only for the numbers, everything is stored by then. */
async function storedMatches(account: AccountRow, folder: FolderRow, q: string): Promise<number[]> {
  return withFolder(
    account,
    'work',
    folder.path,
    async (client) => ((await client.search(client.capabilities.has('X-GM-EXT-1') ? { gmraw: q } : { text: q }, { uid: true })) || []).slice(-SEARCH_CAP),
    { readOnly: true },
  )
}

/** The refresh button: look at the server now, in every mailbox in view. */
export async function refreshNow(userId: number, query: Pick<ListQuery, 'accountId' | 'folderId' | 'role'>): Promise<Problem[]> {
  const accounts = (await listAccounts(userId)).filter((a) => !query.accountId || a.id === query.accountId)
  const only = query.folderId ? await folderOf(query.folderId) : null
  const problems: Problem[] = []
  await perAccount(only ? accounts.filter((a) => a.id === only.account_id) : accounts, problems, async (account) => {
    await syncFolders(account)
    const folder = only ?? (await folderByRole(account, query.role ?? 'inbox'))
    if (folder) await syncFolder(account, folder.id)
  })
  return problems
}

/** People to suggest while typing a recipient: earlier recipients first, then recent senders. */
export async function suggestRecipients(userId: number, q: string): Promise<Address[]> {
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
  const contacts = await db.rows<Row>('SELECT name, email FROM contacts WHERE user_id = ? AND (email LIKE ? OR name LIKE ?) ORDER BY uses DESC, last_used_at DESC LIMIT 8', [userId, like, like])
  const senders =
    contacts.length < 8
      ? await db.rows<Row>(
          `SELECT MAX(m.from_name) AS name, m.from_email AS email FROM messages m JOIN mail_accounts a ON a.id = m.account_id
           WHERE a.user_id = ? AND (m.from_email LIKE ? OR m.from_name LIKE ?) AND m.from_email NOT LIKE '%reply%' GROUP BY m.from_email ORDER BY MAX(m.date) DESC LIMIT 8`,
          [userId, like, like],
        )
      : []
  const out = new Map<string, Address>()
  for (const person of [...contacts, ...senders]) if (person.email && !out.has(person.email)) out.set(person.email, { name: person.name ?? '', email: person.email })
  return [...out.values()].slice(0, 8)
}
