import crypto from 'node:crypto'
import fs from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { checkNewPassword } from '../server/auth/passwords.ts'
import { decrypt, decryptBytes, encrypt, encryptBytes, hashPassword, randomCode, randomPassword, randomToken, verifyPassword } from '../server/lib/crypto.ts'
import { fileHeaders, inside, mimeFor, safeName } from '../server/lib/files.ts'
import { fetchPublic, isInternal } from '../server/lib/net-guard.ts'
import { randomBytes } from '../server/lib/random.ts'
import { limit } from '../server/lib/ratelimit.ts'
import { codeAt, currentStep, matchCode, newSecret } from '../server/lib/totp.ts'

describe('saved credentials', () => {
  it('come back unchanged and never look the same twice', () => {
    const secret = 'pässwörd 🔑 1234'
    const [first, second] = [encrypt(secret), encrypt(secret)]
    expect(first).not.toContain(secret)
    expect(first).not.toBe(second)
    expect(decrypt(first)).toBe(secret)
    expect(decryptBytes(encryptBytes(Buffer.from(secret))).toString()).toBe(secret)
  })

  it('are refused when someone changed them in the database', () => {
    const stored = encrypt('secret')
    const raw = Buffer.from(stored.slice(3), 'base64url')
    raw[raw.length - 1]! ^= 1
    expect(() => decrypt('v1.' + raw.toString('base64url'))).toThrow()
    expect(() => decrypt('secret')).toThrow()
  })
})

describe('random numbers', () => {
  it.skipIf(!fs.existsSync('/dev/urandom'))('stay different in a copy of Node.js that repeats its own', () => {
    const repeated = vi.spyOn(crypto, 'randomBytes').mockImplementation(((size: number) => Buffer.alloc(size, 7)) as never)
    const made = Array.from({ length: 40 }, () => [randomToken(), randomCode(10), newSecret(), encrypt('x'), encryptBytes(Buffer.from('x')).toString('hex')]).flat()
    repeated.mockRestore()
    expect(new Set(made).size).toBe(200)
  })

  it('have the size that was asked for', () => {
    expect([0, 1, 12, 100_000].map((size) => randomBytes(size).length)).toEqual([0, 1, 12, 100_000])
    expect(new Set(randomBytes(100_000)).size).toBe(256)
    expect(randomToken(18)).toMatch(/^[0-9a-f]{36}$/)
  })

  it('make codes in which every character is as likely as the others', () => {
    const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
    const code = randomCode(31_000)
    expect(code).toHaveLength(31_000)
    for (const letter of letters) expect(Math.abs(code.split(letter).length - 1 - 1000), letter).toBeLessThan(200)
    expect(new Set(code).size).toBe(letters.length)
  })
})

describe('sign-in passwords', () => {
  it('are stored as a hash that only the right password matches', async () => {
    const hash = await hashPassword('correct horse')
    expect(hash).toMatch(/^scrypt\$32768\$8\$3\$/)
    const results = await Promise.all([verifyPassword('correct horse', hash), verifyPassword('correct hors', hash), verifyPassword('anything', null)])
    expect(results).toEqual([true, false, false])
  })

  it('have to be long enough and must not repeat the address', () => {
    expect(() => checkNewPassword('short')).toThrow()
    expect(() => checkNewPassword('alex.rivera', { email: 'alex.rivera@example.com', name: 'Alex' })).toThrow()
    expect(() => checkNewPassword('velvet-anchor-91', { email: 'alex@example.com' })).not.toThrow()
    expect(() => checkNewPassword(randomPassword())).not.toThrow()
  })
})

describe('2-step codes', () => {
  // The published examples of RFC 6238, for the secret "12345678901234567890".
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
  it.each([[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']])('match the standard at %i seconds', (seconds, code) => {
    expect(codeAt(secret, Math.floor(seconds / 30))).toBe(code)
  })

  it('work once, with half a minute of tolerance', () => {
    vi.useFakeTimers({ now: new Date('2026-05-04T10:00:10Z') })
    const own = newSecret()
    const now = currentStep()
    expect(own).toMatch(/^[A-Z2-7]{32}$/)
    expect(matchCode(own, codeAt(own, now), null)).toBe(now)
    expect(matchCode(own, codeAt(own, now), now)).toBeNull()
    expect(matchCode(own, codeAt(own, now - 1), null)).toBe(now - 1)
    expect(matchCode(own, codeAt(own, now - 3), null)).toBeNull()
    expect(matchCode(own, '12345', null)).toBeNull()
    vi.useRealTimers()
  })
})

describe('repeated attempts', () => {
  it('are stopped after the limit and allowed again later', () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 })
    for (let i = 0; i < 3; i++) limit('door', 3, 60)
    expect(() => limit('door', 3, 60)).toThrow()
    expect(() => limit('other door', 3, 60)).not.toThrow()
    vi.setSystemTime(1_800_000_061_000)
    expect(() => limit('door', 3, 60)).not.toThrow()
    vi.useRealTimers()
  })
})

describe('addresses inside the network', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'not an address'])('refuses %s', (address) => {
    expect(isInternal(address)).toBe(true)
  })
  it.each(['8.8.8.8', '172.32.0.1', '192.169.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('allows %s', (address) => {
    expect(isInternal(address)).toBe(false)
  })
  it.each(['http://127.0.0.1:3000/', 'http://localhost:3306/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://2130706433/', 'http://0x7f.1/', 'http://169.254.169.254/latest/meta-data/', 'ftp://example.com/', 'file:///etc/passwd', 'https://user:pass@example.com/', 'nonsense'])('does not fetch a template from %s', async (address) => {
    await expect(fetchPublic(address, { bytes: 1000, ms: 2000 })).rejects.toThrow(/private network|full web address/)
  })
})

describe('file names and types', () => {
  it('cleans names without losing the ending', () => {
    expect(safeName('../../etc/passwd')).toBe('etc passwd')
    expect(safeName('a\u202egnp.exe')).toBe('a gnp.exe')
    expect(safeName('  ... ')).toBe('file')
    expect(safeName('Rechnung März.pdf')).toBe('Rechnung März.pdf')
    expect(safeName(`${'x'.repeat(400)}.pdf`)).toMatch(/^x{196}\.pdf$/)
  })

  it('never leaves its own folder', () => {
    expect(inside('/data/uploads', 'abc123.jpg')).toBe('/data/uploads/abc123.jpg')
    for (const name of ['../secret.key', '..', '.env', 'a/b', '', 'a\0b']) expect(() => inside('/data/uploads', name)).toThrow()
  })

  it('goes by the ending when a type says nothing', () => {
    expect(mimeFor('offer.pdf', 'application/octet-stream')).toBe('application/pdf')
    expect(mimeFor('offer.pdf', 'image/png; name=x')).toBe('image/png')
    expect(mimeFor('unknown.xyz')).toBe('application/octet-stream')
  })

  it('never lets a file act as a page of this site', () => {
    for (const mime of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/javascript', 'text/xml']) {
      const headers = fileHeaders('page.html', mime, true)
      expect(headers['Content-Disposition']).toMatch(/^attachment/)
      expect(headers['Content-Security-Policy']).toContain('sandbox')
      expect(headers['X-Content-Type-Options']).toBe('nosniff')
      expect(headers['Content-Type']).not.toMatch(/html|svg|javascript|xml$/)
    }
    expect(fileHeaders('photo.jpg', 'image/jpeg', true)['Content-Disposition']).toMatch(/^inline/)
  })

  it('keeps odd names from breaking out of the header', () => {
    const value = fileHeaders('a"; filename="evil.exe\r\nSet-Cookie: x=1.pdf', 'application/pdf', false)['Content-Disposition']!
    expect(value).not.toMatch(/[\r\n]/)
    expect(value.match(/"/g)).toHaveLength(2)
  })
})
