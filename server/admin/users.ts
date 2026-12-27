import fs from 'node:fs'
import { Router, type Request } from 'express'
import type { AdminUser, AdminUserDetail, Role, UserStatus } from '../../shared/types.ts'
import { checkNewPassword } from '../auth/passwords.ts'
import { resetLink } from '../auth/routes.ts'
import { avatarUrl, describeDevice, endOtherSessions, type UserRow } from '../auth/sessions.ts'
import { removeTwoFactor } from '../auth/two-factor.ts'
import { site } from '../config.ts'
import { db, isDuplicate, json, type Row } from '../db/index.ts'
import { audit } from '../lib/audit.ts'
import { hashPassword, randomPassword } from '../lib/crypto.ts'
import { conflict, invalid, notFound } from '../lib/errors.ts'
import { disconnect, publish } from '../lib/events.ts'
import { mimeFor, safeName } from '../lib/files.ts'
import { me, oneFile, receiveFiles } from '../lib/http.ts'
import { notify } from '../lib/notify.ts'
import { cleanCustomFields } from '../lib/profile-fields.ts'
import { settings, smtpConfig } from '../lib/settings.ts'
import { sendSystemMail } from '../lib/system-mail.ts'
import { deleteUser, keepOneAdmin, saveAvatar } from '../lib/users.ts'
import { email, id, name, parse, z } from '../lib/validate.ts'
import { toRequest, REQUESTS } from '../lib/verification.ts'
import { addAccount, listAccounts, toAccount } from '../mail/accounts.ts'
import { accountInput } from '../mail/input.ts'
import { openSpace } from '../storage/index.ts'
import { saveTemplate, toSummary, toTemplate } from '../templates/index.ts'
import { likeText, paged, toAudit } from './common.ts'

export const adminUserRoutes = Router()

const SELECT = `SELECT u.*,
  (SELECT COUNT(*) FROM mail_accounts a WHERE a.user_id = u.id) AS n_accounts,
  (SELECT COUNT(*) FROM mail_accounts a WHERE a.user_id = u.id AND a.verified_at IS NOT NULL) AS n_verified,
  (SELECT COUNT(*) FROM templates t WHERE t.user_id = u.id) AS n_templates,
  (SELECT COUNT(*) FROM stored_files f JOIN mail_accounts a ON a.id = f.account_id WHERE a.user_id = u.id AND f.is_folder = 0) AS n_files,
  (SELECT COUNT(*) FROM sent_messages s WHERE s.user_id = u.id) AS n_sent
  FROM users u`

const toAdminUser = (row: UserRow & Row): AdminUser => ({
  id: row.id,
  name: row.name,
  email: row.email,
  role: row.role,
  status: row.status,
  avatar: avatarUrl(row),
  twoFactor: Boolean(row.totp_enabled),
  hasPassword: row.password_hash !== null,
  googleLinked: row.google_sub !== null,
  mustChangePassword: Boolean(row.must_change_password),
  customFields: json<Record<string, string>>(row.custom_fields, {}),
  lastLoginAt: row.last_login_at?.toISOString() ?? null,
  lastLoginIp: row.last_login_ip,
  createdAt: row.created_at.toISOString(),
  counts: { accounts: row.n_accounts, verified: row.n_verified, templates: row.n_templates, files: row.n_files, sent: row.n_sent },
})

async function userOr404(req: Request): Promise<UserRow & Row> {
  const row = await db.one<UserRow & Row>(`${SELECT} WHERE u.id = ?`, [parse(id, req.params.id)])
  if (!row) throw notFound('That user')
  return row
}
const again = async (userId: number) => toAdminUser((await db.one<UserRow & Row>(`${SELECT} WHERE u.id = ?`, [userId]))!)

adminUserRoutes.get('/', async (req, res) => {
  const query = parse(
    z.object({ q: z.string().trim().max(200).default(''), status: z.enum(['active', 'pending', 'suspended']).optional(), role: z.enum(['user', 'admin']).optional(), verified: z.string().optional(), sort: z.enum(['newest', 'name', 'seen', 'sent']).default('newest'), page: z.coerce.number().int().min(1).default(1) }),
    req.query,
  )
  const where = ['1 = 1']
  const params: unknown[] = []
  if (query.q) {
    // An address of one of their mailboxes finds a person too.
    where.push('(u.name LIKE ? OR u.email LIKE ? OR EXISTS (SELECT 1 FROM mail_accounts a WHERE a.user_id = u.id AND a.email LIKE ?))')
    params.push(...Array(3).fill(likeText(query.q)))
  }
  if (query.status) where.push('u.status = ?') && params.push(query.status)
  if (query.role) where.push('u.role = ?') && params.push(query.role)
  if (query.verified) where.push('EXISTS (SELECT 1 FROM mail_accounts a WHERE a.user_id = u.id AND a.verified_at IS NOT NULL)')
  const order = { newest: 'u.id DESC', name: 'u.name, u.id', seen: 'u.last_login_at DESC, u.id DESC', sent: 'n_sent DESC, u.id DESC' }[query.sort]
  res.json(await paged<UserRow & Row, AdminUser>({ select: SELECT, count: 'SELECT COUNT(*) FROM users u', where, params, order, page: query.page }, toAdminUser))
})

/* ---------- Creating ---------- */

const status = z.enum(['active', 'pending', 'suspended'])
const role = z.enum(['user', 'admin'])

adminUserRoutes.post('/', async (req, res) => {
  const input = parse(
    z.object({ name, email, password: z.string().max(200).optional(), role: role.default('user'), status: status.default('active'), mustChangePassword: z.boolean().default(true), sendWelcome: z.boolean().default(false), customFields: z.record(z.string(), z.unknown()).default({}) }),
    req.body,
  )
  const temporary = input.password ? null : randomPassword()
  if (input.password) checkNewPassword(input.password, input)
  let userId: number
  try {
    userId = await db.insert('users', {
      name: input.name, email: input.email, password_hash: await hashPassword(input.password || temporary!), role: input.role, status: input.status,
      must_change_password: input.mustChangePassword, custom_fields: cleanCustomFields(input.customFields, { partial: true }), created_by: me(req).id,
    })
  } catch (error) {
    if (isDuplicate(error)) throw invalid({ email: 'There is already a user with this address.' })
    throw error
  }
  await audit(req, 'user.created', input.email, userId)
  let emailed = false
  if (input.sendWelcome && smtpConfig()) {
    const brand = settings().brand.name
    emailed = await sendSystemMail({
      to: input.email,
      subject: `Your ${brand} account`,
      heading: `Welcome to ${brand}`,
      lines: [`Hi ${input.name},`, `${me(req).name} created an account for you. Choose your own password to get started. The link works once, for 3 days.`],
      button: { label: 'Choose a password', url: await resetLink(userId, 3 * 24 * 60) },
    }).then(() => true, (error) => (console.error('Could not send a welcome email:', error.message), false))
  }
  res.status(201).json({ user: await again(userId), temporaryPassword: temporary, emailed })
})

/* ---------- One person, with everything about them ---------- */

adminUserRoutes.get('/:id', async (req, res) => {
  const user = await userOr404(req)
  const [accounts, sessions, requests, templates, files, contacts, activity, sent, drafts] = await Promise.all([
    listAccounts(user.id),
    db.rows('SELECT * FROM sessions WHERE user_id = ? AND expires_at > UTC_TIMESTAMP(3) ORDER BY last_seen_at DESC LIMIT 50', [user.id]),
    db.rows(`${REQUESTS} WHERE r.user_id = ? ORDER BY r.id DESC LIMIT 50`, [user.id]),
    db.rows('SELECT id, user_id, name, category, subject, source, published, uses, updated_at FROM templates WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200', [user.id]),
    db.rows('SELECT f.*, a.email AS account_email FROM stored_files f JOIN mail_accounts a ON a.id = f.account_id WHERE a.user_id = ? AND f.is_folder = 0 ORDER BY f.updated_at DESC LIMIT 200', [user.id]),
    db.rows('SELECT id, name, email, uses, last_used_at FROM contacts WHERE user_id = ? ORDER BY uses DESC, id DESC LIMIT 200', [user.id]),
    db.rows('SELECT * FROM audit_log WHERE subject_user_id = ? ORDER BY id DESC LIMIT 60', [user.id]),
    db.rows("SELECT DATE_FORMAT(sent_at, '%Y-%m-%d') AS day, COUNT(*) AS n FROM sent_messages WHERE user_id = ? AND sent_at >= UTC_DATE() - INTERVAL 29 DAY GROUP BY day", [user.id]),
    db.value('SELECT COUNT(*) FROM drafts WHERE user_id = ?', [user.id]),
  ])
  const detail: AdminUserDetail = {
    user: toAdminUser(user),
    accounts: accounts.map(toAccount),
    sessions: sessions.map((s) => ({ ip: s.ip, device: describeDevice(s.user_agent), createdAt: s.created_at.toISOString(), lastSeenAt: s.last_seen_at.toISOString() })),
    verifications: requests.map(toRequest),
    templates: templates.map(toSummary),
    files: files.map((f) => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, accountId: f.account_id, accountEmail: f.account_email, modifiedAt: f.updated_at.toISOString() })),
    contacts: contacts.map((c) => ({ id: c.id, name: c.name, email: c.email, uses: c.uses, lastUsedAt: c.last_used_at.toISOString() })),
    activity: activity.map(toAudit),
    sent: sent.map((s) => ({ day: s.day, count: s.n })),
    drafts: drafts ?? 0,
  }
  res.json(detail)
})

adminUserRoutes.patch('/:id', async (req, res) => {
  const user = await userOr404(req)
  const input = parse(z.object({ name: name.optional(), email: email.optional(), role: role.optional(), status: status.optional(), mustChangePassword: z.boolean().optional(), customFields: z.record(z.string(), z.unknown()).optional() }), req.body)
  const next: { role: Role; status: UserStatus } = { role: input.role ?? user.role, status: input.status ?? user.status }
  if (user.id === me(req).id && next.status !== 'active') throw conflict('You can’t suspend your own account.')
  if (next.role !== 'admin' || next.status !== 'active') await keepOneAdmin(user)
  try {
    await db.update('users', { ...next, name: input.name, email: input.email, must_change_password: input.mustChangePassword, custom_fields: input.customFields && cleanCustomFields(input.customFields, { partial: true }) }, { id: user.id })
  } catch (error) {
    if (isDuplicate(error)) throw invalid({ email: 'Another user already has this address.' })
    throw error
  }
  if (next.status !== 'active') {
    await endOtherSessions(user.id)
    disconnect(user.id)
  }
  if (next.status !== user.status) {
    await audit(req, `user.${next.status === 'active' ? (user.status === 'pending' ? 'approved' : 'reactivated') : next.status}`, user.email, user.id)
    if (next.status === 'active' && user.status === 'pending' && smtpConfig())
      void sendSystemMail({ to: user.email, subject: `Your ${settings().brand.name} account is ready`, heading: 'You’re in', lines: [`Hi ${user.name},`, 'An administrator approved your account. You can sign in now.'], button: { label: 'Sign in', url: `${site.url}/sign-in` } }).catch((error) => console.error('Could not send an approval email:', error.message))
  }
  if (next.role !== user.role) await audit(req, next.role === 'admin' ? 'user.made_admin' : 'user.made_member', user.email, user.id)
  const edited = [input.name !== undefined && input.name !== user.name && 'name', input.email && input.email !== user.email && 'address', input.customFields && 'profile fields'].filter(Boolean)
  if (edited.length) await audit(req, 'user.edited', `${user.email}: ${edited.join(', ')}`, user.id)
  publish(user.id, { type: 'me.changed' })
  res.json(await again(user.id))
})

adminUserRoutes.post('/:id/avatar', receiveFiles('file', { count: 1, megabytes: () => 10 }), async (req, res) => {
  const user = await userOr404(req)
  await saveAvatar(user, oneFile(req).path)
  publish(user.id, { type: 'me.changed' })
  res.json(await again(user.id))
})

/** Sets a password, makes up a temporary one, or creates a link. The old password cannot be read by anyone, only replaced. */
adminUserRoutes.post('/:id/password', async (req, res) => {
  const user = await userOr404(req)
  const input = parse(z.object({ how: z.enum(['set', 'temporary', 'link']), password: z.string().max(200).optional(), mustChange: z.boolean().default(true) }), req.body)
  if (input.how === 'link') {
    const url = await resetLink(user.id, 24 * 60)
    await audit(req, 'user.reset_link', user.email, user.id)
    const emailed = smtpConfig()
      ? await sendSystemMail({ to: user.email, subject: `Choose a new ${settings().brand.name} password`, heading: 'Choose a new password', lines: [`Hi ${user.name},`, 'An administrator sent you this link. It works once, for 24 hours.'], button: { label: 'Choose a new password', url } }).then(() => true, () => false)
      : false
    return void res.json({ url, emailed })
  }
  const temporary = input.how === 'temporary' ? randomPassword() : null
  if (!temporary) checkNewPassword(input.password ?? '', user)
  await db.update('users', { password_hash: await hashPassword(temporary ?? input.password!), must_change_password: temporary ? true : input.mustChange }, { id: user.id })
  await db.run("DELETE FROM auth_tokens WHERE user_id = ? AND kind IN ('reset', 'challenge')", [user.id])
  await endOtherSessions(user.id, user.id === me(req).id ? req.sessionId : undefined)
  await audit(req, 'user.password_set', user.email, user.id)
  res.json({ temporaryPassword: temporary })
})

adminUserRoutes.post('/:id/two-factor/disable', async (req, res) => {
  const user = await userOr404(req)
  await removeTwoFactor(user.id)
  await audit(req, 'user.two_factor_removed', user.email, user.id)
  await notify(user.id, 'security', '2-step verification was turned off', 'An administrator turned it off for your account. Turn it on again under Settings.', '/settings/security')
  publish(user.id, { type: 'me.changed' })
  res.json(await again(user.id))
})

adminUserRoutes.post('/:id/sign-out', async (req, res) => {
  const user = await userOr404(req)
  await endOtherSessions(user.id, user.id === me(req).id ? req.sessionId : undefined)
  if (user.id !== me(req).id) disconnect(user.id)
  await audit(req, 'user.signed_out', user.email, user.id)
  res.json({ ok: true })
})

adminUserRoutes.delete('/:id', async (req, res) => {
  const user = await userOr404(req)
  if (user.id === me(req).id) throw conflict('You can’t delete yourself here. Use Settings if you want to leave.')
  await deleteUser(user)
  await audit(req, 'user.deleted', user.email, user.id)
  res.json({ ok: true })
})

/* ---------- Adding things for someone ---------- */

adminUserRoutes.post('/:id/accounts', async (req, res) => {
  const user = await userOr404(req)
  const { skipCheck } = parse(z.object({ skipCheck: z.boolean().default(false) }), req.body)
  const row = await addAccount(user.id, parse(accountInput, req.body), { asAdmin: true, skipCheck })
  await audit(req, 'account.connected', `${row.email} for ${user.email}`, user.id)
  publish(user.id, { type: 'account.changed', accountId: row.id })
  res.status(201).json(toAccount(row))
})

adminUserRoutes.get('/:id/templates/:templateId', async (req, res) => {
  const row = await db.one('SELECT * FROM templates WHERE id = ? AND user_id = ?', [parse(id, req.params.templateId), parse(id, req.params.id)])
  if (!row) throw notFound('That template')
  res.json(toTemplate(row))
})
adminUserRoutes.post('/:id/templates', async (req, res) => {
  const user = await userOr404(req)
  const template = await saveTemplate(user.id, req.body, { by: me(req).id })
  await audit(req, 'template.created', `${template.name} for ${user.email}`, user.id)
  res.status(201).json(template)
})
adminUserRoutes.put('/:id/templates/:templateId', async (req, res) => {
  const user = await userOr404(req)
  const template = await saveTemplate(user.id, req.body, { id: parse(id, req.params.templateId), by: me(req).id })
  await audit(req, 'template.edited', `${template.name} of ${user.email}`, user.id)
  res.json(template)
})

adminUserRoutes.post('/:id/files', receiveFiles('file', { count: 1, megabytes: () => settings().limits.fileMb }), async (req, res) => {
  const user = await userOr404(req)
  const { accountId } = parse(z.object({ accountId: id }), req.body)
  const file = oneFile(req)
  const filename = safeName(file.originalname)
  const item = await (await openSpace(user.id, `m${accountId}`)).create({ path: file.path, size: file.size, name: filename, mime: mimeFor(filename, file.mimetype) }, 'root')
  await fs.promises.rm(file.path, { force: true })
  await audit(req, 'file.added', `${item.name} for ${user.email}`, user.id)
  res.status(201).json(item)
})
