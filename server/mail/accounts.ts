import { db, isDuplicate, tx } from '../db/index.ts'
import { encrypt, randomCode, unlock } from '../lib/crypto.ts'
import { AppError, badRequest, conflict, invalid, notFound, upstream } from '../lib/errors.ts'
import { publish } from '../lib/events.ts'
import { html } from '../lib/html-jobs.ts'
import { settings } from '../lib/settings.ts'
import { DRIVE_SCOPE, googleExpired, MAIL_SCOPE, refresh, revoke, type GoogleGrant, type GoogleTokens } from '../google/oauth.ts'
import { MAILBOX_COLORS } from '../../shared/palette.ts'
import type { Account, Provider, Security, ServerSettings } from '../../shared/types.ts'
import { closeConnections, forgetFailures } from './imap.ts'
import { presets } from './providers.ts'
import { isSignInFailure } from './errors.ts'
import { verifyConnection } from './verify.ts'
import { startWatching, stopWatching } from './watch.ts'
import { cut } from '../lib/text.ts'

export interface AccountRow {
  id: number
  user_id: number
  provider: Provider
  email: string
  display_name: string
  username: string
  auth_type: 'password' | 'oauth'
  secret: string
  scopes: string | null
  imap_host: string
  imap_port: number
  imap_security: Security
  smtp_host: string
  smtp_port: number
  smtp_security: Security
  color: string
  signature: string | null
  is_default: number
  sort_order: number
  status: 'ok' | 'auth_error' | 'error'
  status_message: string | null
  verified_at: Date | null
  verified_by: number | null
  verified_name: string | null
  verified_code: string | null
  badge_in_signature: number
  secret_updated_at: Date
  last_sync_at: Date | null
  created_at: Date
}

/** What the browser gets to see. The password or token itself is never part of it. */
export function toAccount(row: AccountRow): Account {
  return {
    id: row.id,
    provider: row.provider,
    email: row.email,
    displayName: row.display_name,
    username: row.username,
    authType: row.auth_type,
    imap: { host: row.imap_host, port: row.imap_port, security: row.imap_security },
    smtp: { host: row.smtp_host, port: row.smtp_port, security: row.smtp_security },
    color: row.color,
    signature: row.signature ?? '',
    isDefault: Boolean(row.is_default),
    status: row.status,
    statusMessage: row.status_message,
    hasDrive: row.auth_type === 'oauth' && (row.scopes ?? '').split(' ').includes(DRIVE_SCOPE),
    verified: row.verified_at ? { at: row.verified_at.toISOString(), name: row.verified_name ?? '', code: row.verified_code ?? '' } : null,
    badgeInSignature: Boolean(row.badge_in_signature),
    secretUpdatedAt: row.secret_updated_at.toISOString(),
    lastSyncAt: row.last_sync_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  }
}

export const listAccounts = (userId: number) => db.rows<AccountRow>('SELECT * FROM mail_accounts WHERE user_id = ? ORDER BY sort_order, id', [userId])

export async function getAccount(userId: number, id: number): Promise<AccountRow> {
  const row = await db.one<AccountRow>('SELECT * FROM mail_accounts WHERE id = ? AND user_id = ?', [id, userId])
  if (!row) throw notFound('That mailbox')
  return row
}
export const findAccount = (id: number) => db.one<AccountRow>('SELECT * FROM mail_accounts WHERE id = ?', [id])

/* ---------- Credentials ---------- */

export type Credentials = { user: string; pass: string } | { user: string; accessToken: string; expiresAt: number }
const refreshing = new Map<number, Promise<GoogleTokens>>()

/** Unlocks what is needed to sign in to the mail server, renewing a Google token that is about to run out. */
export async function credentials(account: AccountRow): Promise<Credentials> {
  if (account.auth_type === 'password') {
    const pass = unlock(account.secret)
    if (pass === null) throw upstream('The saved password of this mailbox can’t be read any more, because this site uses another key now. Enter the password again.', 'mail_auth')
    return { user: account.username, pass }
  }
  const tokens = await googleTokens(account)
  return { user: account.username, accessToken: tokens.accessToken, expiresAt: tokens.expiresAt }
}

export async function googleTokens(account: AccountRow, force = false): Promise<GoogleTokens> {
  if (account.auth_type !== 'oauth') throw badRequest('That mailbox is not connected with Google sign-in.')
  // Read again: another request may have renewed the token since this row was loaded.
  const current = await db.one<{ secret: string }>('SELECT secret FROM mail_accounts WHERE id = ?', [account.id])
  if (!current) throw notFound('That mailbox')
  const saved = unlock(current.secret)
  if (saved === null) throw googleExpired()
  const tokens = JSON.parse(saved) as GoogleTokens
  if (!force && tokens.expiresAt - Date.now() > 120_000) return tokens
  let pending = refreshing.get(account.id)
  if (!pending) {
    pending = refresh(tokens)
      .then(async (next) => {
        await db.update('mail_accounts', { secret: encrypt(JSON.stringify(next)) }, { id: account.id })
        return next
      })
      .catch(async (error) => {
        if (error instanceof AppError && error.code === 'google_expired') await setStatus(account, 'auth_error', error.message)
        throw error
      })
      .finally(() => refreshing.delete(account.id))
    refreshing.set(account.id, pending)
  }
  return pending
}

/** Google may refuse a token before its time, for example after a password change. Then one fresh token is tried before giving up. */
export async function withCredentials<T>(account: AccountRow, work: (login: Credentials) => Promise<T>): Promise<T> {
  try {
    return await work(await credentials(account))
  } catch (error) {
    if (account.auth_type !== 'oauth' || !isSignInFailure(error)) throw error
    await googleTokens(account, true)
    return work(await credentials(account))
  }
}

export async function setStatus(account: AccountRow, status: AccountRow['status'], message: string | null = null): Promise<void> {
  const changed = await db.run('UPDATE mail_accounts SET status = ?, status_message = ? WHERE id = ? AND (status <> ? OR NOT (status_message <=> ?))', [status, message?.slice(0, 500) ?? null, account.id, status, message?.slice(0, 500) ?? null])
  account.status = status
  account.status_message = message
  if (changed.affected) publish(account.user_id, { type: 'account.changed', accountId: account.id })
}

/* ---------- Adding, changing, removing ---------- */

export interface AccountInput {
  provider: Provider
  email: string
  displayName?: string
  username?: string
  password: string
  imap?: ServerSettings
  smtp?: ServerSettings
  color?: string
  signature?: string
}

async function checkRoom(userId: number, provider: Provider, options: { asAdmin?: boolean } = {}): Promise<void> {
  if (options.asAdmin) return
  if (!settings().providers[provider]) throw badRequest('Your administrator has turned off this kind of mailbox.')
  const max = settings().limits.accountsPerUser
  if (((await db.value('SELECT COUNT(*) FROM mail_accounts WHERE user_id = ?', [userId])) ?? 0) >= max) throw badRequest(`You can connect up to ${max} mailboxes.`)
}

async function nextColor(userId: number): Promise<string> {
  const used = new Set((await db.rows<{ color: string }>('SELECT color FROM mail_accounts WHERE user_id = ?', [userId])).map((r) => r.color))
  return MAILBOX_COLORS.find((c) => !used.has(c)) ?? MAILBOX_COLORS[used.size % MAILBOX_COLORS.length]!
}

/** App passwords are shown in groups of four; people paste them with the spaces. */
export const tidyPassword = (provider: Provider, password: string) => (provider === 'custom' ? password : password.replace(/\s+/g, ''))

export function serversFor(input: Pick<AccountInput, 'provider' | 'imap' | 'smtp'>): { imap: ServerSettings; smtp: ServerSettings } {
  if (input.provider !== 'custom') return { imap: presets[input.provider].imap, smtp: presets[input.provider].smtp }
  if (!input.imap || !input.smtp) throw badRequest('Enter the incoming and outgoing servers.')
  return { imap: input.imap, smtp: input.smtp }
}

export async function addAccount(userId: number, input: AccountInput, options: { asAdmin?: boolean; skipCheck?: boolean } = {}): Promise<AccountRow> {
  await checkRoom(userId, input.provider, options)
  if (await db.one('SELECT id FROM mail_accounts WHERE user_id = ? AND email = ?', [userId, input.email])) throw conflict(`${input.email} is already connected.`, 'account_exists')
  const servers = serversFor(input)
  const password = tidyPassword(input.provider, input.password)
  const { username, smtp } = options.skipCheck ? { username: input.username || input.email, smtp: servers.smtp } : await verifyConnection({ ...input, ...servers, password })
  const count = (await db.value('SELECT COUNT(*) FROM mail_accounts WHERE user_id = ?', [userId])) ?? 0
  let id: number
  try {
    id = await db.insert('mail_accounts', {
      user_id: userId,
      provider: input.provider,
      email: input.email,
      display_name: input.displayName ?? '',
      username,
      auth_type: 'password',
      secret: encrypt(password),
      imap_host: servers.imap.host,
      imap_port: servers.imap.port,
      imap_security: servers.imap.security,
      smtp_host: smtp.host,
      smtp_port: smtp.port,
      smtp_security: smtp.security,
      color: input.color ?? (await nextColor(userId)),
      signature: input.signature ? await html.cleanTemplate(input.signature) : null,
      is_default: count === 0,
      sort_order: count,
    })
  } catch (error) {
    if (isDuplicate(error)) throw conflict(`${input.email} is already connected.`, 'account_exists')
    throw error
  }
  const row = (await findAccount(id))!
  void startWatching(row)
  return row
}

export interface AccountChanges {
  displayName?: string
  color?: string
  signature?: string
  badgeInSignature?: boolean
  isDefault?: boolean
  username?: string
  password?: string
  imap?: ServerSettings
  smtp?: ServerSettings
}

export async function updateAccount(account: AccountRow, input: AccountChanges, options: { skipCheck?: boolean } = {}): Promise<AccountRow> {
  const connection = input.password !== undefined || input.username !== undefined || (account.provider === 'custom' && (input.imap !== undefined || input.smtp !== undefined))
  if (connection && account.auth_type === 'oauth') throw badRequest('This mailbox uses Google sign-in. Reconnect it instead of entering a password.')
  let changes: Record<string, unknown> = {
    display_name: input.displayName,
    color: input.color,
    signature: input.signature && (await html.cleanTemplate(input.signature)),
    badge_in_signature: input.badgeInSignature,
  }
  if (connection) {
    const imap = (account.provider === 'custom' && input.imap) || { host: account.imap_host, port: account.imap_port, security: account.imap_security }
    const outgoing = (account.provider === 'custom' && input.smtp) || { host: account.smtp_host, port: account.smtp_port, security: account.smtp_security }
    // Pointing a mailbox at another server must not hand that server the saved password.
    const elsewhere = imap.host !== account.imap_host || outgoing.host !== account.smtp_host || (imap.security === 'none' && account.imap_security !== 'none') || (outgoing.security === 'none' && account.smtp_security !== 'none')
    if (elsewhere && input.password === undefined) throw invalid({ password: 'Enter the password again. The saved one is only used with the servers it was saved for.' })
    const password = input.password !== undefined ? tidyPassword(account.provider, input.password) : unlock(account.secret)
    if (password === null) throw invalid({ password: 'Enter the password again. The saved one can’t be read any more.' })
    const wanted = input.username || account.username
    const { username, smtp } = options.skipCheck ? { username: wanted, smtp: outgoing } : await verifyConnection({ provider: account.provider, email: account.email, username: wanted, password, imap, smtp: outgoing })
    changes = {
      ...changes,
      username,
      secret: encrypt(password),
      ...(input.password !== undefined ? { secret_updated_at: new Date() } : {}),
      imap_host: imap.host, imap_port: imap.port, imap_security: imap.security,
      smtp_host: smtp.host, smtp_port: smtp.port, smtp_security: smtp.security,
      status: 'ok', status_message: null,
    }
  }
  await tx(async (t) => {
    if (input.isDefault) await t.run('UPDATE mail_accounts SET is_default = 0 WHERE user_id = ?', [account.user_id])
    await t.update('mail_accounts', { ...changes, is_default: input.isDefault ? true : undefined }, { id: account.id })
  })
  const row = (await findAccount(account.id))!
  if (connection) await reconnect(row)
  publish(account.user_id, { type: 'account.changed', accountId: account.id })
  return row
}

export async function reconnect(row: AccountRow): Promise<void> {
  forgetFailures(row.id)
  stopWatching(row.id)
  await closeConnections(row.id)
  void startWatching(row)
}

export async function removeAccount(account: AccountRow): Promise<void> {
  stopWatching(account.id)
  await closeConnections(account.id)
  if (account.auth_type === 'oauth') {
    // Give access back to Google as well, unless the person signs in with this same account.
    const linked = await db.one('SELECT id FROM users WHERE id = ? AND email = ? AND google_sub IS NOT NULL', [account.user_id, account.email])
    const tokens = unlock(account.secret)
    if (!linked && tokens) await revoke(JSON.parse(tokens) as GoogleTokens).catch(() => {})
  }
  await db.run('DELETE FROM mail_accounts WHERE id = ?', [account.id])
  if (account.is_default) await db.run('UPDATE mail_accounts SET is_default = 1 WHERE user_id = ? ORDER BY sort_order, id LIMIT 1', [account.user_id])
  publish(account.user_id, { type: 'account.changed', accountId: account.id })
}

/** Saves what Google granted: a new Gmail account, or renewed access for one that is already here. */
export async function attachGoogle(userId: number, grant: GoogleGrant): Promise<number> {
  if (!grant.scopes.includes(MAIL_SCOPE)) throw conflict('Gmail access was not allowed.', 'google_scopes')
  const secret = encrypt(JSON.stringify({ accessToken: grant.accessToken, refreshToken: grant.refreshToken, expiresAt: grant.expiresAt } satisfies GoogleTokens))
  const login = { username: grant.email, auth_type: 'oauth', secret, scopes: grant.scopes.join(' '), status: 'ok', status_message: null, secret_updated_at: new Date() }
  const existing = await db.one<AccountRow>('SELECT * FROM mail_accounts WHERE user_id = ? AND email = ?', [userId, grant.email])
  if (existing) {
    const { imap, smtp } = presets.gmail
    await db.update('mail_accounts', { ...login, provider: 'gmail', imap_host: imap.host, imap_port: imap.port, imap_security: imap.security, smtp_host: smtp.host, smtp_port: smtp.port, smtp_security: smtp.security }, { id: existing.id })
    await reconnect((await findAccount(existing.id))!)
    publish(userId, { type: 'account.changed', accountId: existing.id })
    return existing.id
  }
  await checkRoom(userId, 'gmail')
  const { imap, smtp } = presets.gmail
  const count = (await db.value('SELECT COUNT(*) FROM mail_accounts WHERE user_id = ?', [userId])) ?? 0
  const id = await db.insert('mail_accounts', {
    user_id: userId, provider: 'gmail', email: grant.email, display_name: cut(grant.name, 120), ...login,
    imap_host: imap.host, imap_port: imap.port, imap_security: imap.security,
    smtp_host: smtp.host, smtp_port: smtp.port, smtp_security: smtp.security,
    color: await nextColor(userId), is_default: count === 0, sort_order: count,
  })
  void startWatching((await findAccount(id))!)
  return id
}

/* ---------- Blue tick ---------- */

export async function setVerified(account: AccountRow, by: number, name: string): Promise<void> {
  await db.update('mail_accounts', { verified_at: new Date(), verified_by: by, verified_name: cut(name, 160), verified_code: account.verified_code ?? randomCode(16) }, { id: account.id })
  publish(account.user_id, { type: 'account.changed', accountId: account.id })
}

export async function clearVerified(account: AccountRow): Promise<void> {
  await db.update('mail_accounts', { verified_at: null, verified_by: null, verified_name: null, verified_code: null, badge_in_signature: false }, { id: account.id })
  publish(account.user_id, { type: 'account.changed', accountId: account.id })
}
