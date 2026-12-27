import { Router } from 'express'
import { db } from '../db/index.ts'
import { recent, subscribe } from '../lib/events.ts'
import { me } from '../lib/http.ts'
import { id, parse, z } from '../lib/validate.ts'
import type { Notification } from '../../shared/types.ts'

export const notificationRoutes = Router()

notificationRoutes.get('/', async (req, res) => {
  const rows = await db.rows('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60', [me(req).id])
  res.json(rows.map((n): Notification => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, link: n.link, read: n.read_at !== null, createdAt: n.created_at.toISOString() })))
})

notificationRoutes.post('/read', async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(id).max(200).optional() }), req.body)
  if (ids) {
    if (ids.length) await db.run('UPDATE notifications SET read_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND id IN (?) AND read_at IS NULL', [me(req).id, ids])
  } else await db.run('UPDATE notifications SET read_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND read_at IS NULL', [me(req).id])
  res.json({ ok: true })
})

notificationRoutes.delete('/', async (req, res) => {
  await db.run('DELETE FROM notifications WHERE user_id = ?', [me(req).id])
  res.json({ ok: true })
})

/** New mail, changes and notices: pushed to open pages as they happen, or handed to pages that ask for them. */
export const eventRoutes = Router()
eventRoutes.get('/', (req, res) => subscribe(me(req).id, res))
eventRoutes.get('/recent', (req, res) => {
  res.json(recent(me(req).id, String(req.query.after ?? '')))
})
