import { db, tx } from '../db/index.ts'
import { randomCode, sha256, unlock } from '../lib/crypto.ts'
import { invalid } from '../lib/errors.ts'
import { matchCode } from '../lib/totp.ts'
import type { UserRow } from './sessions.ts'

const normalize = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** Accepts a code from the authenticator app, or one unused recovery code. */
export async function checkSecondFactor(user: UserRow, code: string): Promise<'app' | 'recovery' | null> {
  if (!user.totp_secret) return null
  const secret = unlock(user.totp_secret)
  const step = secret && matchCode(secret, code, user.totp_last_step)
  if (typeof step === 'number') {
    // The condition makes sure the same code cannot be accepted twice at the same moment.
    const claimed = await db.run('UPDATE users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)', [step, user.id, step])
    return claimed.affected === 1 ? 'app' : null
  }
  const plain = normalize(code)
  if (plain.length !== 10) {
    if (secret === null) throw invalid({ code: 'This site uses another key now, so it can’t check the codes of your app any more. Use a recovery code, or ask an administrator to turn 2-step verification off for you.' })
    return null
  }
  const used = await db.run('UPDATE recovery_codes SET used_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND code_hash = ? AND used_at IS NULL', [user.id, sha256(plain)])
  return used.affected === 1 ? 'recovery' : null
}

export async function replaceRecoveryCodes(userId: number): Promise<string[]> {
  const codes = Array.from({ length: 10 }, () => randomCode(10))
  await tx(async (t) => {
    await t.run('DELETE FROM recovery_codes WHERE user_id = ?', [userId])
    for (const code of codes) await t.insert('recovery_codes', { user_id: userId, code_hash: sha256(code) })
  })
  return codes.map((code) => `${code.slice(0, 5)}-${code.slice(5)}`)
}

export async function removeTwoFactor(userId: number): Promise<void> {
  await db.update('users', { totp_secret: null, totp_pending: null, totp_enabled: false, totp_last_step: null }, { id: userId })
  await db.run('DELETE FROM recovery_codes WHERE user_id = ?', [userId])
}
