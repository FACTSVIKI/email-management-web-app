import type { NextFunction, Request, Response } from 'express'
import { site } from '../config.ts'
import { db, json, type Row } from '../db/index.ts'
import { randomToken, sha256 } from '../lib/crypto.ts'
import { AppError, forbidden, unauthorized } from '../lib/errors.ts'
import { settings } from '../lib/settings.ts'
import { defaultPreferences, type Me, type Preferences, type Role, type UserStatus } from '../../shared/types.ts'

const COOKIE = 'np_sid'

export interface UserRow {
  id: number
  name: string
  email: string
  password_hash: string | null
  role: Role
  status: UserStatus
  avatar: string | null
  google_sub: string | null
  totp_secret: string | null
  totp_pending: string | null
  totp_enabled: number
  totp_last_step: number | null
  must_change_password: number
  preferences: unknown
  custom_fields: unknown
  last_login_at: Date | null
  last_login_ip: string | null
  created_at: Date
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: UserRow
    sessionId?: string
  }
}

/** Both cookies of this app hold plain tokens, so there is nothing to decode. */
export function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return null
}

const cookieOptions = () => ({ httpOnly: true, sameSite: 'lax', secure: site.secure, path: '/' }) as const

export async function startSession(req: Request, res: Response, userId: number, remember: boolean): Promise<void> {
  const token = randomToken()
  const days = remember ? settings().security.sessionDays : 1
  const expires = new Date(Date.now() + days * 86_400_000)
  await db.insert('sessions', {
    id: sha256(token),
    user_id: userId,
    remember,
    ip: req.ip ?? null,
    user_agent: (req.get('user-agent') ?? '').slice(0, 400),
    expires_at: expires,
  })
  await db.update('users', { last_login_at: new Date(), last_login_ip: req.ip ?? null }, { id: userId })
  res.cookie(COOKIE, token, { ...cookieOptions(), ...(remember ? { expires } : {}) })
}

export async function endSession(req: Request, res: Response): Promise<void> {
  if (req.sessionId) await db.run('DELETE FROM sessions WHERE id = ?', [req.sessionId])
  res.clearCookie(COOKIE, cookieOptions())
}

export const endOtherSessions = (userId: number, keep?: string) =>
  db.run('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [userId, keep ?? ''])

export async function loadSession(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = readCookie(req, COOKIE)
  if (!token) return next()
  const id = sha256(token)
  const row = await db.one<UserRow & { seen: Date; remember: number }>(
    `SELECT u.*, s.last_seen_at AS seen, s.remember FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > UTC_TIMESTAMP(3) AND u.status = 'active'`,
    [id],
  )
  if (row) {
    req.user = row
    req.sessionId = id
    // Sliding expiry, written at most once every five minutes.
    if (Date.now() - row.seen.getTime() > 300_000) {
      const days = row.remember ? settings().security.sessionDays : 1
      await db.run('UPDATE sessions SET last_seen_at = UTC_TIMESTAMP(3), expires_at = ? WHERE id = ?', [new Date(Date.now() + days * 86_400_000), id])
    }
  }
  next()
}

const needsTwoFactor = (user: UserRow) => {
  const rule = settings().security.requireTwoFactor
  return !user.totp_enabled && (rule === 'everyone' || (rule === 'admins' && user.role === 'admin'))
}

export function gateFor(user: UserRow): Me['gate'] {
  if (user.must_change_password) return 'password'
  return needsTwoFactor(user) ? 'two_factor' : null
}

/** Signed in, but possibly with something left to do first (new password, 2-step verification). */
export function requireSession(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) throw unauthorized()
  next()
}

export function requireUser(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) throw unauthorized()
  const gate = gateFor(req.user)
  if (gate) throw new AppError(403, 'gate', gate === 'password' ? 'Choose a new password first.' : 'Set up 2-step verification first.', { gate })
  next()
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) throw unauthorized()
  if (req.user.role !== 'admin') throw forbidden('Only administrators can do that.')
  next()
}

/**
 * Requests that change something must carry a header that other websites cannot add without this
 * server's permission, and must not come from another origin.
 */
export function guardWrites(req: Request, _res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next()
  const origin = req.get('origin')
  const sameOrigin = !origin || origin === site.url || (URL.canParse(origin) && new URL(origin).host === req.get('host'))
  if (!sameOrigin || req.get('x-requested-with') !== 'nightpost') throw forbidden('This request did not come from the app. Reload the page and try again.')
  next()
}

export const preferencesOf = (row: Pick<UserRow, 'preferences'>): Preferences => ({ ...defaultPreferences, ...json<Partial<Preferences>>(row.preferences, {}) })
export const avatarUrl = (user: { id: number; avatar: string | null }) => (user.avatar ? `/api/avatars/${user.id}?v=${user.avatar.slice(0, 8)}` : null)

export async function toMe(user: UserRow): Promise<Me> {
  const unread = await db.value('SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL', [user.id])
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    avatar: avatarUrl(user),
    twoFactor: Boolean(user.totp_enabled),
    hasPassword: user.password_hash !== null,
    googleLinked: user.google_sub !== null,
    preferences: preferencesOf(user),
    customFields: json<Record<string, string>>(user.custom_fields, {}),
    createdAt: user.created_at.toISOString(),
    gate: gateFor(user),
    unreadNotifications: unread ?? 0,
  }
}

/** "Chrome on Windows" from a user-agent string. */
export function describeDevice(agent: string | null): string {
  if (!agent) return 'Unknown device'
  const browser = [['Edg/', 'Edge'], ['OPR/', 'Opera'], ['YaBrowser/', 'Yandex Browser'], ['SamsungBrowser/', 'Samsung Internet'], ['Firefox/', 'Firefox'], ['Chrome/', 'Chrome'], ['Safari/', 'Safari']].find(([mark]) => agent.includes(mark!))?.[1]
  const system = [['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Android', 'Android'], ['Windows', 'Windows'], ['Mac OS X', 'Mac'], ['CrOS', 'ChromeOS'], ['Linux', 'Linux']].find(([mark]) => agent.includes(mark!))?.[1]
  return [browser ?? 'Unknown browser', system].filter(Boolean).join(' on ')
}

/* ---------- Single-use tokens: 2-step challenges, password resets, Google sign-in state ---------- */

type TokenKind = 'challenge' | 'reset' | 'google'

export async function issueToken(kind: TokenKind, minutes: number, data: { userId?: number; payload?: Row }): Promise<string> {
  const token = randomToken()
  await db.insert('auth_tokens', { id: sha256(token), kind, user_id: data.userId ?? null, payload: data.payload ?? null, expires_at: new Date(Date.now() + minutes * 60_000) })
  return token
}

export async function readToken(kind: TokenKind, token: string): Promise<{ id: string; userId: number | null; payload: Row; attempts: number } | null> {
  const row = await db.one('SELECT * FROM auth_tokens WHERE id = ? AND kind = ? AND expires_at > UTC_TIMESTAMP(3)', [sha256(token), kind])
  return row ? { id: row.id, userId: row.user_id, payload: json<Row>(row.payload, {}), attempts: row.attempts } : null
}

/** Removes the token and reports whether this call was the one that used it. */
export const spendToken = async (id: string) => (await db.run('DELETE FROM auth_tokens WHERE id = ?', [id])).affected === 1
