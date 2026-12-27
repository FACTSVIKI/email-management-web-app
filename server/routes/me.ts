import crypto from 'node:crypto'
import fs from 'node:fs'
import { Router, type Request } from 'express'
import QRCode from 'qrcode'
import { checkNewPassword } from '../auth/passwords.ts'
import { describeDevice, endOtherSessions, endSession, preferencesOf, requireSession, requireUser, toMe, type UserRow } from '../auth/sessions.ts'
import { checkSecondFactor, removeTwoFactor, replaceRecoveryCodes } from '../auth/two-factor.ts'
import { db, isDuplicate } from '../db/index.ts'
import { audit } from '../lib/audit.ts'
import { encrypt, hashPassword, unlock, verifyPassword } from '../lib/crypto.ts'
import { badRequest, conflict, invalid, notFound } from '../lib/errors.ts'
import { dirs, inside, remove } from '../lib/files.ts'
import { me, oneFile, receiveFiles } from '../lib/http.ts'
import { cleanCustomFields } from '../lib/profile-fields.ts'
import { limit } from '../lib/ratelimit.ts'
import { settings } from '../lib/settings.ts'
import { matchCode, newSecret, otpauthUrl } from '../lib/totp.ts'
import { deleteUser, saveAvatar } from '../lib/users.ts'
import { email, name, parse, z } from '../lib/validate.ts'
import type { SessionInfo } from '../../shared/types.ts'

export const meRoutes = Router()
const fresh = async (id: number) => toMe((await db.one<UserRow>('SELECT * FROM users WHERE id = ?', [id]))!)

/** Asks again who is there before something that weakens the account. */
async function confirmIdentity(req: Request, input: { password?: string; code?: string }): Promise<void> {
  const user = me(req)
  limit(`confirm:${user.id}`, 10, 900)
  if (user.password_hash) {
    if (!(await verifyPassword(input.password ?? '', user.password_hash))) throw invalid({ password: 'That is not your current password.' })
  } else if (user.totp_enabled && !(await checkSecondFactor(user, input.code ?? ''))) throw invalid({ code: 'That code is not right.' })
}

/* These two also work while a new password or 2-step verification is still required. */

meRoutes.post('/password', requireSession, async (req, res) => {
  const user = me(req)
  const input = parse(z.object({ current: z.string().max(200).default(''), next: z.string({ error: 'Enter a new password.' }) }), req.body)
  limit(`password:${user.id}`, 10, 900)
  if (user.password_hash && !(await verifyPassword(input.current, user.password_hash))) throw invalid({ current: 'That is not your current password.' })
  checkNewPassword(input.next, user, 'next')
  if (user.password_hash && input.next === input.current) throw invalid({ next: 'Choose a password you haven’t used here before.' })
  await db.update('users', { password_hash: await hashPassword(input.next), must_change_password: false }, { id: user.id })
  await endOtherSessions(user.id, req.sessionId)
  await audit(req, 'auth.password_changed')
  res.json({ me: await fresh(user.id) })
})

meRoutes.post('/two-factor/setup', requireSession, async (req, res) => {
  const user = me(req)
  if (user.totp_enabled) throw conflict('2-step verification is already on.')
  const secret = newSecret()
  await db.update('users', { totp_pending: encrypt(secret) }, { id: user.id })
  const url = otpauthUrl(secret, user.email, settings().brand.name)
  res.json({ secret: secret.match(/.{1,4}/g)!.join(' '), url, qr: await QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }) })
})

meRoutes.post('/two-factor/enable', requireSession, async (req, res) => {
  const user = me(req)
  const input = parse(z.object({ code: z.string().trim().min(6, 'Enter the 6-digit code.').max(12) }), req.body)
  limit(`enable-2fa:${user.id}`, 12, 900)
  if (user.totp_enabled) throw conflict('2-step verification is already on.')
  const secret = user.totp_pending && unlock(user.totp_pending)
  if (!secret) throw badRequest('Start the setup again.')
  const step = matchCode(secret, input.code, null)
  if (step === null) throw invalid({ code: 'That code is not right. Check that your phone’s clock is set automatically.' })
  await db.update('users', { totp_secret: user.totp_pending, totp_pending: null, totp_enabled: true, totp_last_step: step }, { id: user.id })
  const recoveryCodes = await replaceRecoveryCodes(user.id)
  await endOtherSessions(user.id, req.sessionId)
  await audit(req, 'auth.two_factor_on')
  res.json({ me: await fresh(user.id), recoveryCodes })
})

meRoutes.use(requireUser)

meRoutes.post('/two-factor/disable', async (req, res) => {
  const user = me(req)
  const rule = settings().security.requireTwoFactor
  if (rule === 'everyone' || (rule === 'admins' && user.role === 'admin')) throw conflict('Your administrator requires 2-step verification, so it can’t be turned off.')
  await confirmIdentity(req, parse(z.object({ password: z.string().optional(), code: z.string().optional() }), req.body))
  await removeTwoFactor(user.id)
  await audit(req, 'auth.two_factor_off')
  res.json({ me: await fresh(user.id) })
})

meRoutes.post('/two-factor/recovery-codes', async (req, res) => {
  if (!me(req).totp_enabled) throw conflict('Turn on 2-step verification first.')
  await confirmIdentity(req, parse(z.object({ password: z.string().optional(), code: z.string().optional() }), req.body))
  const recoveryCodes = await replaceRecoveryCodes(me(req).id)
  await audit(req, 'auth.recovery_codes_replaced')
  res.json({ recoveryCodes })
})

const preferences = z.object({
  remoteImages: z.enum(['ask', 'always']).optional(),
  density: z.enum(['comfortable', 'compact']).optional(),
  readingPane: z.enum(['right', 'off']).optional(),
  desktopNotifications: z.boolean().optional(),
})

meRoutes.patch('/', async (req, res) => {
  const user = me(req)
  const input = parse(z.object({ name: name.optional(), email: email.optional(), password: z.string().optional(), preferences: preferences.optional(), customFields: z.record(z.string(), z.unknown()).optional() }), req.body)
  const newAddress = input.email && input.email !== user.email ? input.email : undefined
  if (newAddress) await confirmIdentity(req, input)
  try {
    await db.update(
      'users',
      {
        name: input.name,
        email: newAddress,
        preferences: input.preferences ? { ...preferencesOf(user), ...input.preferences } : undefined,
        custom_fields: input.customFields ? cleanCustomFields(input.customFields) : undefined,
      },
      { id: user.id },
    )
  } catch (error) {
    if (isDuplicate(error)) throw invalid({ email: 'Another account already uses this address.' })
    throw error
  }
  if (newAddress) await audit(req, 'user.email_changed', `${user.email} to ${newAddress}`)
  res.json({ me: await fresh(user.id) })
})

meRoutes.post('/avatar', receiveFiles('file', { count: 1, megabytes: () => 10 }), async (req, res) => {
  await saveAvatar(me(req), oneFile(req).path)
  res.json({ me: await fresh(me(req).id) })
})

meRoutes.delete('/avatar', async (req, res) => {
  const user = me(req)
  await db.update('users', { avatar: null }, { id: user.id })
  if (user.avatar) await remove(inside(dirs.avatars, user.avatar))
  res.json({ me: await fresh(user.id) })
})

meRoutes.get('/sessions', async (req, res) => {
  const rows = await db.rows<{ id: string; ip: string | null; user_agent: string | null; created_at: Date; last_seen_at: Date }>('SELECT * FROM sessions WHERE user_id = ? AND expires_at > UTC_TIMESTAMP(3) ORDER BY last_seen_at DESC', [me(req).id])
  // The stored id is already a hash; a shorter hash of it is enough to point at one session.
  const sessions: SessionInfo[] = rows.map((s) => ({ id: publicId(s.id), current: s.id === req.sessionId, ip: s.ip, device: describeDevice(s.user_agent), createdAt: s.created_at.toISOString(), lastSeenAt: s.last_seen_at.toISOString() }))
  res.json(sessions)
})
const publicId = (id: string) => crypto.createHash('sha256').update(id).digest('hex').slice(0, 24)

meRoutes.delete('/sessions/:id', async (req, res) => {
  const rows = await db.rows<{ id: string }>('SELECT id FROM sessions WHERE user_id = ?', [me(req).id])
  const row = rows.find((s) => publicId(s.id) === req.params.id)
  if (!row) throw notFound('That sign-in')
  await db.run('DELETE FROM sessions WHERE id = ?', [row.id])
  res.json({ ok: true })
})

meRoutes.post('/sessions/end-others', async (req, res) => {
  await endOtherSessions(me(req).id, req.sessionId)
  await audit(req, 'auth.signed_out_elsewhere')
  res.json({ ok: true })
})

/** Leaving: removes the account and everything stored here. Mail at Gmail, Yahoo and so on is not touched. */
meRoutes.post('/delete', async (req, res) => {
  const user = me(req)
  const input = parse(z.object({ password: z.string().optional(), code: z.string().optional(), email }), req.body)
  if (input.email !== user.email) throw invalid({ email: 'Type your own sign-in address to confirm.' })
  await confirmIdentity(req, input)
  await deleteUser(user)
  await audit(req, 'user.left', user.email, null, user)
  await endSession(req, res)
  res.json({ ok: true })
})

/* ---------- Pictures of people ---------- */

export const avatarRoutes = Router()
avatarRoutes.get('/:id', requireSession, async (req, res) => {
  const row = await db.one<{ avatar: string | null }>('SELECT avatar FROM users WHERE id = ?', [Number(req.params.id) || 0])
  // People see their own picture; administrators see everyone's.
  if (!row?.avatar || (me(req).role !== 'admin' && me(req).id !== Number(req.params.id))) throw notFound('That picture')
  res.set({ 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }).type('webp')
  const file = fs.createReadStream(inside(dirs.avatars, row.avatar))
  file.on('error', () => res.status(404).end())
  file.pipe(res)
})
