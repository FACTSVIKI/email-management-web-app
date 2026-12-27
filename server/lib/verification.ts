import fs from 'node:fs'
import { db, json, type Row } from '../db/index.ts'
import { clearVerified, findAccount, setVerified, type AccountRow } from '../mail/accounts.ts'
import type { AdminVerification, VerificationRequest } from '../../shared/types.ts'
import { decryptBytes, encryptBytes, randomToken } from './crypto.ts'
import { conflict, notFound } from './errors.ts'
import { dirs, inside, mimeFor, remove, safeName } from './files.ts'
import type { ReceivedFile } from './http.ts'
import { notify } from './notify.ts'

export interface StoredDocument { file: string; name: string; mime: string; size: number }
export const documentsOf = (row: Row) => json<StoredDocument[]>(row.documents, [])

export const toRequest = (row: Row): VerificationRequest => ({
  id: row.id,
  accountId: row.account_id,
  accountEmail: row.account_email,
  provider: row.provider,
  fullName: row.full_name,
  category: row.category,
  website: row.website,
  reason: row.reason ?? '',
  documents: documentsOf(row).map(({ name, mime, size }) => ({ name, mime, size })),
  status: row.status,
  reviewNote: row.review_note,
  createdAt: row.created_at.toISOString(),
  reviewedAt: row.reviewed_at?.toISOString() ?? null,
})

export const REQUESTS = `SELECT r.*, a.email AS account_email, a.provider, a.verified_at, u.name AS user_name, u.email AS user_email, reviewer.name AS reviewer_name
  FROM verification_requests r JOIN mail_accounts a ON a.id = r.account_id JOIN users u ON u.id = r.user_id LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by`
export const toAdminRequest = (row: Row): AdminVerification => ({ ...toRequest(row), user: { id: row.user_id, name: row.user_name, email: row.user_email }, reviewer: row.reviewer_name, accountVerified: row.verified_at !== null })

/** Identity papers are encrypted on disk and can only be opened through the admin panel. */
export async function keepDocuments(files: ReceivedFile[]): Promise<StoredDocument[]> {
  const out: StoredDocument[] = []
  for (const file of files) {
    const target = `${randomToken(15)}.bin`
    await fs.promises.writeFile(inside(dirs.documents, target), encryptBytes(await fs.promises.readFile(file.path)), { mode: 0o600 })
    const name = safeName(file.originalname)
    out.push({ file: target, name, mime: mimeFor(name, file.mimetype), size: file.size })
  }
  return out
}
export async function readDocument(document: StoredDocument): Promise<Buffer> {
  const stored = await fs.promises.readFile(inside(dirs.documents, document.file)).catch(() => null)
  if (!stored) throw notFound('That document')
  try {
    return decryptBytes(stored)
  } catch {
    throw conflict('This document can’t be opened any more, because this site uses another key now.')
  }
}
export async function dropDocuments(row: Row): Promise<void> {
  for (const document of documentsOf(row)) await remove(inside(dirs.documents, document.file))
  await db.update('verification_requests', { documents: [] }, { id: row.id })
}

/** Gives the blue tick, with or without a request behind it. */
export async function grantTick(account: AccountRow, by: number, name: string, note = ''): Promise<void> {
  await setVerified(account, by, name)
  await db.run("UPDATE verification_requests SET status = 'approved', reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(3), review_note = ? WHERE account_id = ? AND status = 'pending'", [by, note || null, account.id])
  await notify(account.user_id, 'verification.approved', `${account.email} now has the blue tick`, note || 'It shows next to your name for everyone who uses this app.', '/verification')
}

export async function declineRequest(id: number, by: number, note: string): Promise<Row> {
  const row = await db.one(`${REQUESTS} WHERE r.id = ?`, [id])
  if (!row) throw notFound('That request')
  if (row.status !== 'pending') throw conflict('This request was already answered.')
  await db.update('verification_requests', { status: 'rejected', reviewed_by: by, reviewed_at: new Date(), review_note: note }, { id })
  await notify(row.user_id, 'verification.rejected', `The blue tick for ${row.account_email} was not approved`, note, '/verification')
  return row
}

export async function removeTick(account: AccountRow, note: string): Promise<void> {
  if (!account.verified_at) throw conflict('This mailbox has no blue tick.')
  await clearVerified(account)
  await notify(account.user_id, 'verification.removed', `The blue tick was removed from ${account.email}`, note, '/verification')
}

export async function accountOr404(id: number): Promise<AccountRow> {
  const account = await findAccount(id)
  if (!account) throw notFound('That mailbox')
  return account
}
