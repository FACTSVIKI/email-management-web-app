import { config } from './config.ts'
import { db, readPacketLimit } from './db/index.ts'
import { migrate } from './db/migrations.ts'
import { hashPassword, randomPassword } from './lib/crypto.ts'
import { loadSettings } from './lib/settings.ts'
import { seedLibrary } from './templates/index.ts'

/** Gets the database ready: tables, settings and ready-made templates. Says whether anyone can run the site yet. */
export async function prepareDatabase(): Promise<{ hasAdmin: boolean }> {
  const applied = await migrate()
  await loadSettings()
  const megabytes = (await readPacketLimit()) / 1024 / 1024
  if (megabytes < 16) console.warn(`MySQL accepts only ${Math.round(megabytes)} MB at once, so templates and drafts with large pictures can’t be saved. Set max_allowed_packet to 64M in its settings (my.cnf or my.ini) and restart it.`)
  if (applied.includes('001_initial')) await seedLibrary()
  return { hasAdmin: Boolean(await db.value("SELECT COUNT(*) FROM users WHERE role = 'admin'")) }
}

export async function makeFirstAdmin(admin: { name: string; email: string; password: string; mustChange?: boolean }): Promise<void> {
  await db.run(
    "INSERT INTO users (name, email, password_hash, role, status, must_change_password) VALUES (?, ?, ?, 'admin', 'active', ?) ON DUPLICATE KEY UPDATE role = 'admin', status = 'active'",
    [admin.name, admin.email, await hashPassword(admin.password), admin.mustChange ? 1 : 0],
  )
}

/** All of that, and an administrator from the settings, or with a password made up here. */
export async function prepare(): Promise<{ firstAdmin: { email: string; password: string | null } | null }> {
  if ((await prepareDatabase()).hasAdmin) return { firstAdmin: null }
  const { name, password } = config.admin
  const email = config.admin.email || 'admin@example.com'
  const made = password ? null : randomPassword()
  await makeFirstAdmin({ name, email, password: made ?? password, mustChange: made !== null })
  return { firstAdmin: { email, password: made } }
}
