import { Router } from 'express'
import type { AdminOverview, Provider } from '../../shared/types.ts'
import { avatarUrl } from '../auth/sessions.ts'
import { db, type Row } from '../db/index.ts'
import { parse, z } from '../lib/validate.ts'
import { likeText, paged, toAudit } from './common.ts'

export const adminOverviewRoutes = Router()
const DAYS = 30

/** One entry for each of the last 30 days, with zeros for the quiet ones. */
function daily(rows: { day: string; n: number }[]): { day: string; count: number }[] {
  const counts = new Map(rows.map((r) => [r.day, r.n]))
  return Array.from({ length: DAYS }, (_, i) => {
    const day = new Date(Date.now() - (DAYS - 1 - i) * 86_400_000).toISOString().slice(0, 10)
    return { day, count: counts.get(day) ?? 0 }
  })
}

adminOverviewRoutes.get('/overview', async (_req, res) => {
  // Whole days, today included, so that the totals and the charts count the same things.
  const since = `UTC_DATE() - INTERVAL ${DAYS - 1} DAY`
  const perDay = (table: string, column: string) => db.rows<{ day: string; n: number }>(`SELECT DATE_FORMAT(${column}, '%Y-%m-%d') AS day, COUNT(*) AS n FROM ${table} WHERE ${column} >= ${since} GROUP BY day`)
  const [totals, signups, sent, providers, health, recentUsers, recentActivity] = await Promise.all([
    db.one(`SELECT
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM users WHERE created_at < ${since}) AS users_before,
      (SELECT COUNT(*) FROM users WHERE status = 'pending') AS pending_users,
      (SELECT COUNT(*) FROM mail_accounts) AS accounts,
      (SELECT COUNT(*) FROM mail_accounts WHERE created_at < ${since}) AS accounts_before,
      (SELECT COUNT(*) FROM mail_accounts WHERE verified_at IS NOT NULL) AS verified,
      (SELECT COUNT(*) FROM verification_requests WHERE status = 'pending') AS pending_verifications,
      (SELECT COUNT(*) FROM templates) AS templates,
      (SELECT COUNT(*) FROM stored_files WHERE is_folder = 0) AS files,
      (SELECT COUNT(*) FROM sent_messages WHERE sent_at >= ${since}) AS sent30,
      (SELECT COUNT(*) FROM sent_messages WHERE sent_at < ${since} AND sent_at >= UTC_DATE() - INTERVAL ${DAYS * 2 - 1} DAY) AS sent_before`),
    perDay('users', 'created_at'),
    perDay('sent_messages', 'sent_at'),
    db.rows<{ provider: Provider; n: number }>('SELECT provider, COUNT(*) AS n FROM mail_accounts GROUP BY provider ORDER BY n DESC'),
    db.rows<{ status: 'ok' | 'auth_error' | 'error'; n: number }>('SELECT status, COUNT(*) AS n FROM mail_accounts GROUP BY status'),
    db.rows('SELECT id, name, email, avatar, status, created_at FROM users ORDER BY id DESC LIMIT 6'),
    db.rows('SELECT * FROM audit_log ORDER BY id DESC LIMIT 8'),
  ])
  const t = totals!
  const overview: AdminOverview = {
    totals: { users: t.users, accounts: t.accounts, verified: t.verified, pendingVerifications: t.pending_verifications, pendingUsers: t.pending_users, templates: t.templates, files: t.files, sent30: t.sent30 },
    previous: { users: t.users_before, accounts: t.accounts_before, sent30: t.sent_before },
    signups: daily(signups),
    sent: daily(sent),
    providers: providers.map((p) => ({ provider: p.provider, count: p.n })),
    accountHealth: { ok: 0, auth_error: 0, error: 0, ...Object.fromEntries(health.map((h) => [h.status, h.n])) },
    recentUsers: recentUsers.map((u) => ({ id: u.id, name: u.name, email: u.email, avatar: avatarUrl(u as { id: number; avatar: string | null }), status: u.status, createdAt: u.created_at.toISOString() })),
    recentActivity: recentActivity.map(toAudit),
  }
  res.json(overview)
})

adminOverviewRoutes.get('/activity', async (req, res) => {
  const query = parse(z.object({ q: z.string().trim().max(200).default(''), kind: z.enum(['auth', 'user', 'account', 'verification', 'library', 'template', 'data', 'settings', 'file']).optional(), page: z.coerce.number().int().min(1).default(1) }), req.query)
  const where = ['1 = 1']
  const params: unknown[] = []
  if (query.q) {
    where.push('(actor_name LIKE ? OR detail LIKE ? OR ip LIKE ? OR action LIKE ?)')
    params.push(...Array(4).fill(likeText(query.q)))
  }
  if (query.kind) where.push('action LIKE ?') && params.push(`${query.kind}.%`)
  res.json(await paged<Row, ReturnType<typeof toAudit>>({ select: 'SELECT * FROM audit_log', count: 'SELECT COUNT(*) FROM audit_log', where, params, order: 'id DESC', page: query.page }, toAudit))
})
