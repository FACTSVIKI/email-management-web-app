import crypto from 'node:crypto'
import { randomBytes } from './random.ts'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const STEP = 30

export function newSecret(): string {
  return Array.from(randomBytes(32), (byte) => ALPHABET[byte & 31]).join('')
}

function base32(secret: string): Buffer {
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const char of secret.replace(/=+$/, '').toUpperCase()) {
    value = (value << 5) | ALPHABET.indexOf(char)
    bits += 5
    if (bits >= 8) {
      bits -= 8
      out.push((value >>> bits) & 255)
      value &= (1 << bits) - 1
    }
  }
  return Buffer.from(out)
}

export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const mac = crypto.createHmac('sha1', base32(secret)).update(counter).digest()
  const offset = mac[19]! & 15
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

export const currentStep = () => Math.floor(Date.now() / 1000 / STEP)

/**
 * Returns the time step the code belongs to, or null. One step either side is accepted for clock drift,
 * and steps up to `lastStep` are refused so a code cannot be used twice.
 */
export function matchCode(secret: string, code: string, lastStep: number | null): number | null {
  const given = Buffer.from(code.replace(/\s/g, ''))
  if (given.length !== 6) return null
  const now = currentStep()
  for (const step of [now, now - 1, now + 1]) {
    if (lastStep !== null && step <= lastStep) continue
    if (crypto.timingSafeEqual(Buffer.from(codeAt(secret, step)), given)) return step
  }
  return null
}

export const otpauthUrl = (secret: string, account: string, issuer: string) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP}`
