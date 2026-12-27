import { Router } from 'express'
import type { AdminVerification } from '../../shared/types.ts'
import { db, type Row } from '../db/index.ts'
import { audit } from '../lib/audit.ts'
import { conflict, notFound } from '../lib/errors.ts'
import { fileHeaders } from '../lib/files.ts'
import { me } from '../lib/http.ts'
import { id, parse, z } from '../lib/validate.ts'
import { accountOr404, declineRequest, documentsOf, dropDocuments, grantTick, readDocument, REQUESTS, toAdminRequest } from '../lib/verification.ts'
import { likeText, paged } from './common.ts'

export const adminVerificationRoutes = Router()

async function request(value: unknown): Promise<Row> {
  const row = await db.one(`${REQUESTS} WHERE r.id = ?`, [parse(id, value)])
  if (!row) throw notFound('That request')
  return row
}

adminVerificationRoutes.get('/', async (req, res) => {
  const query = parse(z.object({ status: z.enum(['pending', 'approved', 'rejected', 'canceled', 'all']).default('pending'), q: z.string().trim().max(200).default(''), page: z.coerce.number().int().min(1).default(1) }), req.query)
  const where = ['1 = 1']
  const params: unknown[] = []
  if (query.status !== 'all') where.push('r.status = ?') && params.push(query.status)
  if (query.q) {
    where.push('(a.email LIKE ? OR r.full_name LIKE ? OR u.name LIKE ? OR u.email LIKE ?)')
    params.push(...Array(4).fill(likeText(query.q)))
  }
  const count = 'SELECT COUNT(*) FROM verification_requests r JOIN mail_accounts a ON a.id = r.account_id JOIN users u ON u.id = r.user_id'
  // Oldest first while people are waiting, newest first when looking back.
  res.json(await paged<Row, AdminVerification>({ select: REQUESTS, count, where, params, order: query.status === 'pending' ? 'r.id' : 'r.id DESC', page: query.page }, toAdminRequest))
})

adminVerificationRoutes.get('/:id', async (req, res) => {
  res.json(toAdminRequest(await request(req.params.id)))
})

adminVerificationRoutes.get('/:id/documents/:index', async (req, res) => {
  const row = await request(req.params.id)
  const document = documentsOf(row)[Number(req.params.index)]
  if (!document) throw notFound('That document')
  res.set({ ...fileHeaders(document.name, document.mime, req.query.download !== '1'), 'Cache-Control': 'no-store' }).send(await readDocument(document))
})

adminVerificationRoutes.post('/:id/approve', async (req, res) => {
  const row = await request(req.params.id)
  if (row.status !== 'pending') throw conflict('This request was already answered.')
  const input = parse(z.object({ name: z.string().trim().max(160).optional(), note: z.string().trim().max(1000).default('') }), req.body)
  await grantTick(await accountOr404(row.account_id), me(req).id, input.name || row.full_name, input.note)
  await audit(req, 'verification.approved', `${row.account_email} as ${input.name || row.full_name}`, row.user_id)
  res.json(toAdminRequest(await request(row.id)))
})

adminVerificationRoutes.post('/:id/decline', async (req, res) => {
  const { note } = parse(z.object({ note: z.string({ error: 'Say why, so they know what to fix.' }).trim().min(3, 'Say why, so they know what to fix.').max(1000) }), req.body)
  const row = await declineRequest(parse(id, req.params.id), me(req).id, note)
  await audit(req, 'verification.declined', row.account_email, row.user_id)
  res.json(toAdminRequest(await request(row.id)))
})

adminVerificationRoutes.delete('/:id', async (req, res) => {
  const row = await request(req.params.id)
  await dropDocuments(row)
  await db.run('DELETE FROM verification_requests WHERE id = ?', [row.id])
  await audit(req, 'verification.deleted', row.account_email, row.user_id)
  res.json({ ok: true })
})
