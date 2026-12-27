import { db } from '../db/index.ts'
import { badRequest, conflict, notFound } from '../lib/errors.ts'
import { publish } from '../lib/events.ts'
import type { FolderRole } from '../../shared/types.ts'
import { findAccount, type AccountRow } from './accounts.ts'
import { withClient, withFolder } from './imap.ts'
import { getMessages, type MessageRow } from './list.ts'
import { folderByRole, folderOf, markChanged, syncFolder, syncFolders, type FolderRow } from './sync.ts'

export type MailAction = 'read' | 'unread' | 'star' | 'unstar' | 'archive' | 'trash' | 'spam' | 'inbox' | 'move' | 'delete'

const FLAGS = { read: ['\\Seen', true, 'seen'], unread: ['\\Seen', false, 'seen'], star: ['\\Flagged', true, 'flagged'], unstar: ['\\Flagged', false, 'flagged'] } as const
const isFlag = (action: MailAction): action is keyof typeof FLAGS => action in FLAGS

/** Finds where a message should go, making the folder when a mail server does not have one yet. */
async function destination(account: AccountRow, role: FolderRole, fallbackName: string): Promise<FolderRow> {
  const existing = (await folderByRole(account, role)) ?? (role === 'archive' ? await folderByRole(account, 'all') : null)
  if (existing) return existing
  await withClient(account, 'work', (client) => client.mailboxCreate(fallbackName))
  const created = (await syncFolders(account)).find((f) => f.role === role || f.path === fallbackName)
  if (!created) throw conflict(`This mailbox has no ${fallbackName} folder and one could not be created.`)
  return created
}

async function recount(folderId: number): Promise<void> {
  await db.run('UPDATE folders SET unread = GREATEST(0, (SELECT COUNT(*) FROM messages m WHERE m.folder_id = folders.id AND m.seen = 0)) WHERE id = ? AND backfilled = 1', [folderId])
}

/**
 * Gmail keeps one copy of each message and shows it in several folders. These are the other places
 * where a message is stored here, which have to follow when it changes in one of them.
 */
async function twins(account: AccountRow, rows: MessageRow[]): Promise<{ id: number; folder_id: number; seen: number; flagged: number }[]> {
  const ids = rows.map((r) => r.message_id).filter(Boolean)
  if (account.provider !== 'gmail' || !ids.length) return []
  return db.rows('SELECT id, folder_id, seen, flagged FROM messages WHERE account_id = ? AND message_id IN (?) AND id NOT IN (?)', [account.id, ids, rows.map((r) => r.id)])
}

async function countSeen(folderId: number, change: number): Promise<void> {
  await db.run('UPDATE folders SET unread = GREATEST(0, CAST(unread AS SIGNED) + ?) WHERE id = ?', [change, folderId])
  await recount(folderId)
}

export async function setFlag(rows: MessageRow[], action: keyof typeof FLAGS): Promise<void> {
  const [flag, on, column] = FLAGS[action]
  const affected = rows.filter((r) => Boolean(r[column]) !== on)
  if (!affected.length) return
  markChanged(affected.map((r) => r.id))
  for (const [folderId, group] of Map.groupBy(affected, (r) => r.folder_id)) {
    const [account, folder] = await Promise.all([findAccount(group[0]!.account_id), folderOf(folderId)])
    if (!account || !folder) continue
    const uids = group.map((r) => r.uid)
    await withFolder(account, 'work', folder.path, (client) => (on ? client.messageFlagsAdd(uids, [flag], { uid: true }) : client.messageFlagsRemove(uids, [flag], { uid: true })))
    await db.run(`UPDATE messages SET ${column} = ? WHERE id IN (?)`, [on ? 1 : 0, group.map((r) => r.id)])
    if (column === 'seen') await countSeen(folderId, on ? -group.length : group.length)
    const others = (await twins(account, group)).filter((t) => Boolean(t[column]) !== on)
    if (others.length) {
      markChanged(others.map((t) => t.id))
      await db.run(`UPDATE messages SET ${column} = ? WHERE id IN (?)`, [on ? 1 : 0, others.map((t) => t.id)])
      if (column === 'seen') for (const [id, same] of Map.groupBy(others, (t) => t.folder_id)) await countSeen(id, on ? -same.length : same.length)
    }
    publish(account.user_id, { type: 'mail.changed', accountId: account.id, folderId })
  }
}

/** Moves messages and keeps their identity here, so the change can be undone. */
async function move(account: AccountRow, from: FolderRow, to: FolderRow, rows: MessageRow[]): Promise<void> {
  if (from.id === to.id) return
  const removes = to.role === 'trash' || to.role === 'spam'
  if (account.provider === 'gmail' && from.role === 'all' && !removes) {
    // Everything stays in Gmail's "All Mail"; putting it in another folder only adds a label.
    await withFolder(account, 'work', from.path, (client) => client.messageCopy(rows.map((r) => r.uid), to.path, { uid: true }))
    return syncFolder(account, to.id)
  }
  const others = removes ? await twins(account, rows) : []
  const result = await withFolder(account, 'work', from.path, (client) => client.messageMove(rows.map((r) => r.uid), to.path, { uid: true }))
  if (result === false) throw conflict('The mail server did not move the message. Refresh and try again.')
  for (const row of rows) {
    const uid = result.uidMap?.get(row.uid)
    if (!uid) {
      await db.run('DELETE FROM messages WHERE id = ?', [row.id])
      continue
    }
    // The new folder may already have been synced and hold this message under its new number.
    await db.run('DELETE FROM messages WHERE folder_id = ? AND uid = ? AND id <> ?', [to.id, uid, row.id])
    await db.run('UPDATE messages SET folder_id = ?, uid = ? WHERE id = ?', [to.id, uid, row.id])
  }
  const unread = rows.filter((r) => !r.seen).length
  await db.run('UPDATE folders SET total = GREATEST(0, CAST(total AS SIGNED) - ?), unread = GREATEST(0, CAST(unread AS SIGNED) - ?) WHERE id = ?', [rows.length, unread, from.id])
  await db.run('UPDATE folders SET total = total + ?, unread = unread + ? WHERE id = ?', [rows.length, unread, to.id])
  const stale = others.filter((t) => t.folder_id !== to.id)
  if (stale.length) await db.run('DELETE FROM messages WHERE id IN (?)', [stale.map((t) => t.id)])
  publish(account.user_id, { type: 'mail.changed', accountId: account.id })
  if (!result.uidMap?.size) void syncFolder(account, to.id).catch(() => {})
}

/** Archiving something found in Gmail's "All Mail" means taking it out of the inbox. */
async function leaveInbox(account: AccountRow, from: FolderRow, rows: MessageRow[]): Promise<void> {
  await withFolder(account, 'work', from.path, (client) => client.messageFlagsRemove(rows.map((r) => r.uid), ['\\Inbox'], { uid: true, useLabels: true }))
  const inbox = await folderByRole(account, 'inbox')
  if (inbox) await syncFolder(account, inbox.id)
  publish(account.user_id, { type: 'mail.changed', accountId: account.id })
}

async function remove(account: AccountRow, from: FolderRow, rows: MessageRow[]): Promise<void> {
  await withFolder(account, 'work', from.path, (client) => client.messageDelete(rows.map((r) => r.uid), { uid: true }))
  await db.run('DELETE FROM messages WHERE id IN (?)', [rows.map((r) => r.id)])
  const unread = rows.filter((r) => !r.seen).length
  await db.run('UPDATE folders SET total = GREATEST(0, CAST(total AS SIGNED) - ?), unread = GREATEST(0, CAST(unread AS SIGNED) - ?) WHERE id = ?', [rows.length, unread, from.id])
  publish(account.user_id, { type: 'mail.changed', accountId: account.id, folderId: from.id })
}

const PLACES: Partial<Record<MailAction, [FolderRole, string]>> = { archive: ['archive', 'Archive'], trash: ['trash', 'Trash'], spam: ['spam', 'Spam'], inbox: ['inbox', 'INBOX'] }

/** Applies one action to any mix of messages. Returns where each one came from, for undo. */
export async function applyAction(userId: number, ids: number[], action: MailAction, folderId?: number): Promise<{ from: { id: number; folderId: number }[]; permanent: boolean }> {
  const rows = await getMessages(userId, ids)
  if (!rows.length) throw notFound('That message')
  if (isFlag(action)) {
    await setFlag(rows, action)
    return { from: [], permanent: false }
  }
  const from = rows.map((r) => ({ id: r.id, folderId: r.folder_id }))
  let permanent = false
  for (const [sourceId, group] of Map.groupBy(rows, (r) => r.folder_id)) {
    const [account, source] = await Promise.all([findAccount(group[0]!.account_id), folderOf(sourceId)])
    if (!account || !source) continue
    if (action === 'delete' || (action === 'trash' && source.role === 'trash')) {
      await remove(account, source, group)
      permanent = true
      continue
    }
    let target: FolderRow | null
    if (action === 'move') {
      target = folderId ? await folderOf(folderId) : null
      if (!target || target.account_id !== account.id) throw badRequest('Messages can only be moved inside the mailbox they belong to.')
    } else target = await destination(account, ...PLACES[action]!)
    if (action === 'archive' && source.role === 'all') await leaveInbox(account, source, group)
    else await move(account, source, target, group)
  }
  return { from: permanent ? [] : from, permanent }
}

export async function markAnswered(row: MessageRow): Promise<void> {
  const [account, folder] = await Promise.all([findAccount(row.account_id), folderOf(row.folder_id)])
  if (!account || !folder) return
  await withFolder(account, 'work', folder.path, (client) => client.messageFlagsAdd([row.uid], ['\\Answered'], { uid: true }))
  markChanged([row.id])
  await db.update('messages', { answered: true }, { id: row.id })
  publish(account.user_id, { type: 'mail.changed', accountId: account.id, folderId: folder.id })
}
