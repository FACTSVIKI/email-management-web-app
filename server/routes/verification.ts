import { Router } from 'express'
import { db } from '../db/index.ts'
import { audit } from '../lib/audit.ts'
import { conflict, forbidden, invalid, notFound } from '../lib/errors.ts'
import { me, received, receiveFiles } from '../lib/http.ts'
import { notifyAdmins } from '../lib/notify.ts'
import { limit } from '../lib/ratelimit.ts'
import { settings } from '../lib/settings.ts'
import { id, parse, z } from '../lib/validate.ts'
import { dropDocuments, keepDocuments, REQUESTS, toRequest } from '../lib/verification.ts'
import { getAccount } from '../mail/accounts.ts'

export const verificationRoutes = Router()

verificationRoutes.get('/', async (req, res) => {
  res.json((await db.rows(`${REQUESTS} WHERE r.user_id = ? ORDER BY r.id DESC LIMIT 100`, [me(req).id])).map(toRequest))
})

verificationRoutes.post('/', receiveFiles('documents', { count: 5, megabytes: () => 10 }), async (req, res) => {
  const rules = settings().verification
  if (!rules.enabled) throw forbidden('Verification requests are closed at the moment.')
  limit(`verification:${me(req).id}`, 10, 3600)
  const input = parse(
    z.object({
      accountId: id,
      fullName: z.string({ error: 'Enter the name to show with the tick.' }).trim().min(2, 'Enter the name to show with the tick.').max(160),
      category: z.string().trim().max(80).default(''),
      website: z.string().trim().max(500).default('').refine((v) => !v || /^https?:\/\/\S+$/i.test(v), 'Enter a web address that starts with https://.'),
      reason: z.string({ error: 'Tell us who runs this address.' }).trim().min(10, 'Write a sentence or two about who runs this address.').max(4000),
    }),
    req.body,
  )
  if (rules.categories.length && !rules.categories.includes(input.category)) throw invalid({ category: 'Pick one of the options.' })
  const files = received(req)
  if (rules.requireDocument && !files.length) throw invalid({ documents: 'Attach at least one document.' })
  if (files.some((f) => !/^(image\/(jpeg|png|webp|heic)|application\/pdf)$/.test(f.mimetype))) throw invalid({ documents: 'Attach pictures or PDF files.' })
  const account = await getAccount(me(req).id, input.accountId)
  if (account.verified_at) throw conflict(`${account.email} already has the blue tick.`)
  if (await db.one("SELECT id FROM verification_requests WHERE account_id = ? AND status = 'pending'", [account.id])) throw conflict('A request for this address is already waiting for an answer.')
  const requestId = await db.insert('verification_requests', {
    user_id: me(req).id, account_id: account.id, full_name: input.fullName, category: input.category, website: input.website, reason: input.reason, documents: await keepDocuments(files),
  })
  await audit(req, 'verification.requested', account.email)
  await notifyAdmins('verification.requested', `${input.fullName} asks for the blue tick`, account.email, `/admin/verification?request=${requestId}`)
  res.status(201).json(toRequest((await db.one(`${REQUESTS} WHERE r.id = ?`, [requestId]))!))
})

verificationRoutes.post('/:id/cancel', async (req, res) => {
  const row = await db.one("SELECT * FROM verification_requests WHERE id = ? AND user_id = ? AND status = 'pending'", [parse(id, req.params.id), me(req).id])
  if (!row) throw notFound('That request')
  await db.update('verification_requests', { status: 'canceled' }, { id: row.id })
  await dropDocuments(row)
  res.json({ ok: true })
})
