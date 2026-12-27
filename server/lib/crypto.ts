import crypto from 'node:crypto'
import { appSecret } from '../config.ts'
import { randomBytes } from './random.ts'

const key = (purpose: string) => Buffer.from(crypto.hkdfSync('sha256', appSecret, 'nightpost', purpose, 32))
const vaultKey = key('stored-credentials')

/** AES-256-GCM. Used for mailbox passwords, Google tokens and 2-step secrets before they reach MySQL. */
export function encrypt(plain: string): string {
  const iv = randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', vaultKey, iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return 'v1.' + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
}

export function decrypt(stored: string): string {
  const raw = Buffer.from(stored.slice(3), 'base64url')
  if (!stored.startsWith('v1.') || raw.length < 28) throw new Error('Unreadable credential')
  const decipher = crypto.createDecipheriv('aes-256-gcm', vaultKey, raw.subarray(0, 12))
  decipher.setAuthTag(raw.subarray(12, 28))
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
}

/** The same, or null for what was locked with another key. That happens when a site moves to another server without its key file. */
export function unlock(stored: string): string | null {
  try {
    return decrypt(stored)
  } catch {
    return null
  }
}

const scrypt = (password: string, salt: Buffer, n: number, r: number, p: number) =>
  new Promise<Buffer>((resolve, reject) =>
    crypto.scrypt(password.normalize('NFKC'), salt, 32, { N: n, r, p, maxmem: 256 * n * r }, (e, out) => (e ? reject(e) : resolve(out))),
  )

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const [n, r, p] = [2 ** 15, 8, 3]
  const hash = await scrypt(password, salt, n, r, p)
  return ['scrypt', n, r, p, salt.toString('base64url'), hash.toString('base64url')].join('$')
}

// Compared against when an address is unknown, so a wrong address takes as long as a wrong password.
const decoy = hashPassword(randomBytes(16).toString('hex'))

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = (stored ?? (await decoy)).split('$')
  if (scheme !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64url')
  const actual = await scrypt(password, Buffer.from(salt, 'base64url'), Number(n), Number(r), Number(p))
  return crypto.timingSafeEqual(actual, expected) && stored !== null
}

/** Letters and digits only: firewalls see two dashes in a cookie or an address as an attack on the database. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('hex')
export const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex')

/** Readable codes without look-alike characters. */
export function randomCode(length: number, alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'): string {
  // Bytes above the last full round are left out, or the first characters would come up more often.
  const fair = 256 - (256 % alphabet.length)
  let code = ''
  while (code.length < length) {
    const [byte] = randomBytes(1)
    if (byte! < fair) code += alphabet[byte! % alphabet.length]
  }
  return code
}

/** A temporary password that is easy to read out and type. */
export const randomPassword = () => [randomCode(4), randomCode(4), randomCode(4)].join('-').toLowerCase()

const linkKey = key('signed-links')
export const sign = (value: string) => crypto.createHmac('sha256', linkKey).update(value).digest('base64url')

/** The same protection for files, used for identity documents that people send in. */
export function encryptBytes(data: Buffer): Buffer {
  const iv = randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', vaultKey, iv)
  const body = Buffer.concat([cipher.update(data), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body])
}
export function decryptBytes(stored: Buffer): Buffer {
  const decipher = crypto.createDecipheriv('aes-256-gcm', vaultKey, stored.subarray(0, 12))
  decipher.setAuthTag(stored.subarray(12, 28))
  return Buffer.concat([decipher.update(stored.subarray(28)), decipher.final()])
}
