import { db } from '../db/index.ts'
import { publish } from './events.ts'
import { cut } from './text.ts'

export async function notify(userId: number, kind: string, title: string, body = '', link: string | null = null): Promise<void> {
  await db.insert('notifications', { user_id: userId, kind, title: cut(title, 200), body: cut(body, 1000), link })
  publish(userId, { type: 'notification', title, body, link })
}

export async function notifyAdmins(kind: string, title: string, body = '', link: string | null = null): Promise<void> {
  const admins = await db.rows<{ id: number }>("SELECT id FROM users WHERE role = 'admin' AND status = 'active'")
  await Promise.all(admins.map((admin) => notify(admin.id, kind, title, body, link)))
}
