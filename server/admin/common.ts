import type { AuditEntry, Paged } from '../../shared/types.ts'
import { db, type Row } from '../db/index.ts'

export const PAGE_SIZE = 50
export const likeText = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`

/** One page of a table, with the total so the panel can show how much there is. */
export async function paged<R, T>(q: { select: string; count: string; where: string[]; params: unknown[]; order: string; page: number; size?: number }, map: (row: R) => T): Promise<Paged<T>> {
  const size = q.size ?? PAGE_SIZE
  const where = q.where.length ? `WHERE ${q.where.join(' AND ')}` : ''
  const [rows, total] = await Promise.all([db.rows<R>(`${q.select} ${where} ORDER BY ${q.order} LIMIT ? OFFSET ?`, [...q.params, size, (q.page - 1) * size]), db.value(`${q.count} ${where}`, q.params)])
  return { items: rows.map(map), total: total ?? 0, page: q.page, pages: Math.max(1, Math.ceil((total ?? 0) / size)) }
}

export const toAudit = (row: Row): AuditEntry => ({ id: row.id, actor: row.actor_name || 'Someone not signed in', action: row.action, detail: row.detail, ip: row.ip, createdAt: row.created_at.toISOString() })
