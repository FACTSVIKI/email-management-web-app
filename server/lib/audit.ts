import type { Request } from 'express'
import { db } from '../db/index.ts'
import { cut } from './text.ts'

/**
 * Records who did what. Details name things; they never contain passwords, codes or message text.
 * Someone who is only just signing in has no session yet, so those places say who it is.
 */
export async function audit(req: Request | null, action: string, detail = '', subjectUserId?: number | null, actor: { id: number; name: string; email: string } | null = req?.user ?? null): Promise<void> {
  await db
    .insert('audit_log', {
      actor_id: actor?.id ?? null,
      actor_name: actor ? cut(`${actor.name} <${actor.email}>`, 190) : '',
      action,
      subject_user_id: subjectUserId ?? actor?.id ?? null,
      detail: cut(detail, 500),
      ip: req?.ip ?? null,
    })
    .catch((error) => console.error('Could not write to the activity log:', error.message))
}
