import { Router, type Request, type Response } from 'express'
import { site } from '../config.ts'
import { db, isDuplicate, type Row } from '../db/index.ts'
import { audit } from '../lib/audit.ts'
import { hashPassword, verifyPassword } from '../lib/crypto.ts'
import { AppError, conflict, FAILED, forbidden, invalid, unauthorized } from '../lib/errors.ts'
import { notifyAdmins } from '../lib/notify.ts'
import { clearLimit, limit } from '../lib/ratelimit.ts'
import { googleConfig, settings, smtpConfig } from '../lib/settings.ts'
import { sendSystemMail } from '../lib/system-mail.ts'
import { email, name, parse, z } from '../lib/validate.ts'
import { authorizeUrl, exchangeCode } from '../google/oauth.ts'
import { attachGoogle } from '../mail/accounts.ts'
import { cleanCustomFields } from '../lib/profile-fields.ts'
import { checkNewPassword } from './passwords.ts'
import { endOtherSessions, endSession, issueToken, readCookie, readToken, requireSession, spendToken, startSession, toMe, type UserRow } from './sessions.ts'
import { checkSecondFactor } from './two-factor.ts'
import { cut } from '../lib/text.ts'

export const authRoutes = Router()
const password = z.string({ error: 'Enter a password.' }).min(1, 'Enter a password.').max(200, 'Use 200 characters or fewer.')

const refuseInactive = (user: UserRow) => {
  if (user.status === 'pending') throw new AppError(403, 'pending', 'Your account is waiting for an administrator to approve it.')
  if (user.status === 'suspended') throw new AppError(403, 'suspended', 'This account has been suspended. Contact your administrator.')
}

authRoutes.get('/me', async (req, res) => {
  res.json({ me: req.user ? await toMe(req.user) : null })
})

authRoutes.post('/register', async (req, res) => {
  const mode = settings().registration.mode
  if (mode === 'closed') throw forbidden('New accounts are created by an administrator on this site.')
  limit(`register:${req.ip}`, 10, 3600)
  const input = parse(z.object({ name, email, password, customFields: z.record(z.string(), z.unknown()).default({}) }), req.body)
  checkNewPassword(input.password, input)
  const customFields = cleanCustomFields(input.customFields, { signUp: true })
  let userId: number
  try {
    userId = await db.insert('users', {
      name: input.name,
      email: input.email,
      password_hash: await hashPassword(input.password),
      status: mode === 'approval' ? 'pending' : 'active',
      custom_fields: customFields,
    })
  } catch (error) {
    if (isDuplicate(error)) throw invalid({ email: 'There is already an account with this address. Sign in instead.' })
    throw error
  }
  await audit(req, 'user.registered', input.email, userId, { id: userId, name: input.name, email: input.email })
  if (mode === 'approval') {
    await notifyAdmins('user.pending', `${input.name} is waiting for approval`, input.email, `/admin/users/${userId}`)
    return void res.status(201).json({ pending: true })
  }
  await startSession(req, res, userId, true)
  const user = await db.one<UserRow>('SELECT * FROM users WHERE id = ?', [userId])
  res.status(201).json({ me: await toMe(user!) })
})

authRoutes.post('/login', async (req, res) => {
  const input = parse(z.object({ email, password, remember: z.boolean().default(true) }), req.body)
  const attempts = `login:${req.ip}:${input.email}`
  limit(`login:${req.ip}`, 60, 900)
  limit(attempts, 8, 900)
  const user = await db.one<UserRow>('SELECT * FROM users WHERE email = ?', [input.email])
  if (!(await verifyPassword(input.password, user?.password_hash ?? null)) || !user) {
    if (user) await audit(req, 'auth.failed', user.email, user.id)
    throw new AppError(401, 'wrong_password', 'That email address and password don’t match.')
  }
  refuseInactive(user)
  clearLimit(attempts)
  if (user.totp_enabled) {
    const challenge = await issueToken('challenge', 10, { userId: user.id, payload: { remember: input.remember } })
    return void res.json({ challenge })
  }
  await startSession(req, res, user.id, input.remember)
  await audit(req, 'auth.signed_in', '', user.id, user)
  res.json({ me: await toMe(user) })
})

authRoutes.post('/login/verify', async (req, res) => {
  const input = parse(z.object({ challenge: z.string().min(1), code: z.string().trim().min(6, 'Enter the 6-digit code.').max(20) }), req.body)
  limit(`verify:${req.ip}`, 40, 900)
  const token = await readToken('challenge', input.challenge)
  if (!token?.userId) throw new AppError(410, 'challenge_expired', 'That took too long. Sign in again.')
  const user = await db.one<UserRow>('SELECT * FROM users WHERE id = ?', [token.userId])
  if (!user) throw unauthorized()
  refuseInactive(user)
  const method = await checkSecondFactor(user, input.code)
  if (!method) {
    await db.run('UPDATE auth_tokens SET attempts = attempts + 1 WHERE id = ?', [token.id])
    if (token.attempts + 1 >= 6) {
      await spendToken(token.id)
      throw new AppError(410, 'challenge_expired', 'Too many wrong codes. Sign in again.')
    }
    throw invalid({ code: 'That code is not right. Codes change every 30 seconds.' })
  }
  if (!(await spendToken(token.id))) throw new AppError(410, 'challenge_expired', 'That sign-in was already used. Sign in again.')
  await startSession(req, res, user.id, token.payload.remember !== false)
  await audit(req, 'auth.signed_in', method === 'recovery' ? 'With a recovery code' : 'With 2-step verification', user.id, user)
  const left = await db.value('SELECT COUNT(*) FROM recovery_codes WHERE user_id = ? AND used_at IS NULL', [user.id])
  res.json({ me: await toMe(user), ...(method === 'recovery' ? { recoveryCodesLeft: left } : {}) })
})

authRoutes.post('/logout', async (req, res) => {
  await endSession(req, res)
  res.json({ ok: true })
})

/* ---------- Forgotten passwords ---------- */

export async function resetLink(userId: number, minutes = 60): Promise<string> {
  await db.run("DELETE FROM auth_tokens WHERE user_id = ? AND kind = 'reset'", [userId])
  return `${site.url}/reset/${await issueToken('reset', minutes, { userId })}`
}

authRoutes.post('/forgot', async (req, res) => {
  const input = parse(z.object({ email }), req.body)
  limit(`forgot:${req.ip}`, 10, 3600)
  limit(`forgot:${input.email}`, 4, 3600)
  if (!smtpConfig()) throw new AppError(FAILED, 'no_system_mail', 'This site can’t send reset emails yet. Ask your administrator to reset your password.')
  // Answer before looking anything up: neither the reply nor its timing says whether the address exists.
  res.json({ ok: true })
  const user = await db.one<UserRow>("SELECT * FROM users WHERE email = ? AND status = 'active'", [input.email])
  if (!user) return
  const url = await resetLink(user.id)
  await sendSystemMail({
    to: user.email,
    subject: `Reset your ${settings().brand.name} password`,
    heading: 'Choose a new password',
    lines: [`Hi ${user.name},`, 'Someone asked to reset the password for this address. The link works once, for one hour.', 'If that wasn’t you, ignore this message and your password stays the same.'],
    button: { label: 'Choose a new password', url },
  }).catch((error) => console.error('Could not send a password reset email:', error.message))
  await audit(req, 'auth.reset_requested', user.email, user.id)
})

authRoutes.get('/reset/:token', async (req, res) => {
  const token = await readToken('reset', String(req.params.token))
  const user = token?.userId ? await db.one<UserRow>('SELECT * FROM users WHERE id = ?', [token.userId]) : null
  res.json({ valid: Boolean(user), email: user?.email ?? null })
})

authRoutes.post('/reset', async (req, res) => {
  const input = parse(z.object({ token: z.string().min(1), password }), req.body)
  limit(`reset:${req.ip}`, 20, 3600)
  const token = await readToken('reset', input.token)
  const user = token?.userId ? await db.one<UserRow>('SELECT * FROM users WHERE id = ?', [token.userId]) : null
  if (!token || !user) throw new AppError(410, 'reset_expired', 'This link has expired or was already used. Ask for a new one.')
  checkNewPassword(input.password, user)
  const hash = await hashPassword(input.password)
  if (!(await spendToken(token.id))) throw new AppError(410, 'reset_expired', 'This link was already used. Ask for a new one.')
  await db.update('users', { password_hash: hash, must_change_password: false }, { id: user.id })
  await endOtherSessions(user.id)
  await audit(req, 'auth.password_reset', '', user.id, user)
  // The person still signs in afterwards, so 2-step verification is never skipped by a reset.
  res.json({ ok: true, email: user.email })
})

/* ---------- Google ---------- */

const STATE_COOKIE = 'np_google'

/** `sign-in` signs in or signs up; `connect` adds a Gmail account and `link` turns on Google sign-in for whoever is signed in. */
authRoutes.get('/google/start', async (req, res) => {
  const input = parse(z.object({ mode: z.enum(['sign-in', 'connect', 'link']).default('sign-in'), hint: z.string().max(190).optional() }), req.query)
  if (!googleConfig()) return void res.redirect('/sign-in?problem=google_off')
  if (input.mode !== 'sign-in' && !req.user) return void res.redirect('/sign-in')
  const browser = await issueToken('google', 15, {})
  const { url, verifier } = authorizeUrl(browser, input.hint)
  await db.run("UPDATE auth_tokens SET payload = ? WHERE id = SHA2(?, 256)", [JSON.stringify({ mode: input.mode, verifier, userId: req.user?.id ?? null }), browser])
  // Google's answer is only accepted in the browser that started the request.
  res.cookie(STATE_COOKIE, browser, { httpOnly: true, sameSite: 'lax', secure: site.secure, path: '/api/auth/google', maxAge: 900_000 })
  res.redirect(url)
})

authRoutes.get('/google/callback', async (req, res) => {
  const state = String(req.query.state ?? '')
  const token = state && state === readCookie(req, STATE_COOKIE) ? await readToken('google', state) : null
  res.clearCookie(STATE_COOKIE, { path: '/api/auth/google' })
  const mode = token?.payload.mode as string | undefined
  const back = mode === 'connect' ? '/settings/mailboxes' : mode === 'link' ? '/settings/security' : '/sign-in'
  const leave = (problem: string) => res.redirect(`${back}?problem=${problem}`)
  if (!token || !(await spendToken(token.id))) return void res.redirect('/sign-in?problem=google_expired')
  if (req.query.error) return void leave('google_cancelled')
  try {
    const grant = await exchangeCode(String(req.query.code ?? ''), token.payload.verifier)
    if (mode !== 'sign-in' && (!req.user || req.user.id !== token.payload.userId)) return void res.redirect('/sign-in?problem=google_expired')
    if (mode === 'link') {
      if (await db.one('SELECT id FROM users WHERE google_sub = ? AND id <> ?', [grant.sub, req.user!.id])) return void leave('google_taken')
      await db.update('users', { google_sub: grant.sub }, { id: req.user!.id })
      await audit(req, 'auth.google_linked', grant.email)
      return void res.redirect('/settings/security?linked=1')
    }
    if (mode === 'connect') {
      const accountId = await attachGoogle(req.user!.id, grant)
      await audit(req, 'account.connected', grant.email)
      return void res.redirect(`/settings/mailboxes?connected=${accountId}`)
    }
    await signInWithGoogle(req, res, grant)
  } catch (error) {
    if (!(error instanceof AppError)) console.error('Google sign-in failed:', error)
    leave(error instanceof AppError ? error.code : 'google_failed')
  }
})

/** Someone who leaves "read your mail" unticked can still sign in; the mailbox is then connected later, from inside. */
async function connectQuietly(userId: number, grant: Awaited<ReturnType<typeof exchangeCode>>): Promise<void> {
  await attachGoogle(userId, grant).catch((error) => {
    if (!(error instanceof AppError)) throw error
  })
}

async function signInWithGoogle(req: Request, res: Response, grant: Awaited<ReturnType<typeof exchangeCode>>): Promise<void> {
  let user = await db.one<UserRow>('SELECT * FROM users WHERE google_sub = ?', [grant.sub])
  if (!user) {
    // An existing password account is never taken over by address alone; its owner links Google from inside.
    if (await db.one('SELECT id FROM users WHERE email = ?', [grant.email])) throw conflict('Sign in with your password first.', 'google_existing')
    const mode = settings().registration.mode
    if (mode === 'closed' || !settings().registration.google) throw forbidden()
    const data: Row = { name: cut(grant.name, 120), email: grant.email, google_sub: grant.sub, status: mode === 'approval' ? 'pending' : 'active' }
    const userId = await db.insert('users', data)
    await audit(req, 'user.registered', `${grant.email} with Google`, userId, { id: userId, name: grant.name, email: grant.email })
    await connectQuietly(userId, grant)
    if (mode === 'approval') {
      await notifyAdmins('user.pending', `${grant.name} is waiting for approval`, grant.email, `/admin/users/${userId}`)
      return void res.redirect('/sign-in?problem=pending')
    }
    user = (await db.one<UserRow>('SELECT * FROM users WHERE id = ?', [userId]))!
  } else {
    if (user.status !== 'active') return void res.redirect(`/sign-in?problem=${user.status}`)
    // Signing in again also renews access to the mailbox, if it is still connected.
    if (await db.one('SELECT id FROM mail_accounts WHERE user_id = ? AND email = ?', [user.id, grant.email])) await connectQuietly(user.id, grant)
  }
  if (user.totp_enabled) {
    const challenge = await issueToken('challenge', 10, { userId: user.id, payload: { remember: true } })
    return void res.redirect(`/sign-in#challenge=${challenge}`)
  }
  await startSession(req, res, user.id, true)
  await audit(req, 'auth.signed_in', 'With Google', user.id, user)
  res.redirect('/mail')
}

authRoutes.post('/google/unlink', requireSession, async (req, res) => {
  if (!req.user!.password_hash) throw conflict('Set a password first, or you would have no way to sign in.')
  await db.update('users', { google_sub: null }, { id: req.user!.id })
  await audit(req, 'auth.google_unlinked')
  res.json({ ok: true })
})
