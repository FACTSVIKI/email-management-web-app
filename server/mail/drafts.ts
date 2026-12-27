import { db, json, type Row } from '../db/index.ts'
import { notFound } from '../lib/errors.ts'
import { deleteUploads, getUploads } from '../lib/uploads.ts'
import type { Address, Draft, ReplyContext } from '../../shared/types.ts'
import { cut } from '../lib/text.ts'

export interface DraftInput {
  accountId: number | null
  to: Address[]
  cc: Address[]
  bcc: Address[]
  subject: string
  html: string
  attachments: string[]
  reply: ReplyContext | null
}

async function toDraft(row: Row): Promise<Draft> {
  const people = json<{ to?: Address[]; cc?: Address[]; bcc?: Address[] }>(row.recipients, {})
  return {
    id: row.id,
    accountId: row.account_id,
    to: people.to ?? [],
    cc: people.cc ?? [],
    bcc: people.bcc ?? [],
    subject: row.subject,
    html: row.html ?? '',
    attachments: await getUploads(row.user_id, json<string[]>(row.attachments, [])),
    reply: json<ReplyContext | null>(row.reply, null),
    updatedAt: row.updated_at.toISOString(),
  }
}

export async function listDrafts(userId: number): Promise<Draft[]> {
  const rows = await db.rows('SELECT * FROM drafts WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT 200', [userId])
  return Promise.all(rows.map(toDraft))
}

export async function getDraft(userId: number, id: number): Promise<Draft> {
  const row = await db.one('SELECT * FROM drafts WHERE id = ? AND user_id = ?', [id, userId])
  if (!row) throw notFound('That draft')
  return toDraft(row)
}

export async function saveDraft(userId: number, input: DraftInput, id?: number): Promise<Draft> {
  if (input.accountId && !(await db.one('SELECT id FROM mail_accounts WHERE id = ? AND user_id = ?', [input.accountId, userId]))) input.accountId = null
  const data = {
    account_id: input.accountId,
    subject: cut(input.subject, 1000),
    recipients: { to: input.to, cc: input.cc, bcc: input.bcc },
    html: input.html,
    attachments: input.attachments,
    reply: input.reply,
  }
  if (id) {
    if (!(await db.one('SELECT id FROM drafts WHERE id = ? AND user_id = ?', [id, userId]))) throw notFound('That draft')
    await db.update('drafts', { ...data, reply: input.reply ?? null, account_id: input.accountId ?? null }, { id, user_id: userId })
    return getDraft(userId, id)
  }
  return getDraft(userId, await db.insert('drafts', { ...data, user_id: userId }))
}

export async function deleteDraft(userId: number, id: number): Promise<void> {
  const row = await db.one('SELECT attachments, html FROM drafts WHERE id = ? AND user_id = ?', [id, userId])
  if (!row) return
  await db.run('DELETE FROM drafts WHERE id = ? AND user_id = ?', [id, userId])
  const inline = [...String(row.html ?? '').matchAll(/\/api\/uploads\/([\w-]+)/g)].map((m) => m[1]!)
  await deleteUploads(userId, [...json<string[]>(row.attachments, []), ...inline])
}
