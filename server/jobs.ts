import fs from 'node:fs'
import path from 'node:path'
import { db } from './db/index.ts'
import { dirs, remove } from './lib/files.ts'
import { uploadPath } from './lib/uploads.ts'
import { documentsOf, dropDocuments } from './lib/verification.ts'

/** Housekeeping that keeps the database and the data folder from filling up with leftovers. */
export async function tidy(): Promise<void> {
  await db.run('DELETE FROM sessions WHERE expires_at < UTC_TIMESTAMP(3)')
  await db.run('DELETE FROM auth_tokens WHERE expires_at < UTC_TIMESTAMP(3)')
  await db.run('DELETE FROM notifications WHERE created_at < UTC_TIMESTAMP() - INTERVAL 180 DAY')
  await db.run('DELETE FROM audit_log WHERE created_at < UTC_TIMESTAMP() - INTERVAL 2 YEAR')

  // Attachments that never became part of a draft or a message.
  const stale = await db.rows<{ id: string }>(
    `SELECT u.id FROM uploads u WHERE u.created_at < UTC_TIMESTAMP() - INTERVAL 2 DAY
     AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.user_id = u.user_id AND (JSON_CONTAINS(d.attachments, JSON_QUOTE(u.id)) OR d.html LIKE CONCAT('%/api/uploads/', u.id, '%'))) LIMIT 500`,
  )
  for (const { id } of stale) await remove(uploadPath(id))
  if (stale.length) await db.run('DELETE FROM uploads WHERE id IN (?)', [stale.map((u) => u.id)])

  // Identity documents are only needed until a decision has settled.
  const decided = await db.rows("SELECT id, documents FROM verification_requests WHERE status <> 'pending' AND COALESCE(reviewed_at, created_at) < UTC_TIMESTAMP() - INTERVAL 30 DAY AND JSON_LENGTH(documents) > 0 LIMIT 200")
  for (const row of decided) if (documentsOf(row).length) await dropDocuments(row)

  const day = Date.now() - 86_400_000
  for (const name of await fs.promises.readdir(dirs.tmp)) {
    const file = path.join(dirs.tmp, name)
    const info = await fs.promises.stat(file).catch(() => null)
    if (info && info.mtimeMs < day) await remove(file)
  }
}

export function startJobs(): NodeJS.Timeout {
  const run = () => void tidy().catch((error) => console.error('Housekeeping failed:', error))
  run()
  return setInterval(run, 30 * 60_000)
}
