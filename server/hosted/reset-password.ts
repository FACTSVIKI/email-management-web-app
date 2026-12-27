import fs from 'node:fs'
import { db } from '../db/index.ts'
import { removeTwoFactor } from '../auth/two-factor.ts'
import { hashPassword } from '../lib/crypto.ts'
import { passwordProblem } from '../lib/password-rules.ts'
import { settings } from '../lib/settings.ts'

/**
 * The way back in for owners who lost their password. Only someone who can put files into the folder of the app can use it:
 * an email address on the first line of reset-password.txt, a new password on the second.
 */
export function createReset(file: string) {
  let seen = ''
  return async function look(): Promise<void> {
    const text = await fs.promises.readFile(file, 'utf8').catch(() => null)
    if (text === null || text === seen) return
    const [email = '', password = ''] = text.replace(/^\ufeff/, '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
    const problem = await reset(email.toLowerCase(), password)
    if (!problem) return void (await fs.promises.rm(file, { force: true }))
    seen = `# ${problem}\n# The first line below is the email address, the second the new password. Write both and save. The app looks here\n# every few seconds and removes this file once the password is changed.\n${email}\n`
    await fs.promises.writeFile(file, seen, { mode: 0o600 })
  }
}

async function reset(email: string, password: string): Promise<string | null> {
  if (!email || !password) return 'Write the email address you sign in with on the first line and a new password on the second.'
  const user = await db.one<{ id: number }>('SELECT id FROM users WHERE email = ?', [email])
  if (!user) {
    const admins = await db.rows<{ email: string }>("SELECT email FROM users WHERE role = 'admin' ORDER BY id LIMIT 5")
    return `Nobody uses ${email} on this site. The administrators are: ${admins.map((a) => a.email).join(', ')}.`
  }
  const problem = passwordProblem(password, settings().security.minPasswordLength, email)
  if (problem) return problem
  await db.update('users', { password_hash: await hashPassword(password), must_change_password: false, status: 'active' }, { id: user.id })
  await removeTwoFactor(user.id)
  await db.run('DELETE FROM sessions WHERE user_id = ?', [user.id])
  console.error(`The password of ${email} was changed with reset-password.txt.`)
  return null
}
