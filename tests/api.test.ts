import crypto from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { strFromU8, unzipSync } from 'fflate'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'

/** Runs the whole server against a real MySQL database. Nothing in here needs a mail server or the internet. */

const PASSWORD = 'velvet-anchor-91'
let address = ''
let server: Server
let db: typeof import('../server/db/index.ts').db
let codeAt: typeof import('../server/lib/totp.ts').codeAt

interface Answer { status: number; data: any; headers: Headers }
class Person {
  static count = 1
  cookies = new Map<string, string>()
  // Every person comes from an address of their own, so the limits on attempts don't meet.
  ip = `198.51.100.${Person.count++}`
  constructor(public email = '') {}

  async ask(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
    const form = body instanceof FormData
    const answer = await fetch(address + path, {
      method,
      redirect: 'manual',
      headers: { 'X-Forwarded-For': this.ip, Cookie: [...this.cookies].map((c) => c.join('=')).join('; '), 'X-Requested-With': 'nightpost', ...(body && !form ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    })
    for (const cookie of answer.headers.getSetCookie()) {
      const [name, value] = cookie.split(';')[0]!.split('=')
      if (value && !cookie.includes('1970')) this.cookies.set(name!, value)
      else this.cookies.delete(name!)
    }
    const type = answer.headers.get('content-type') ?? ''
    return { status: answer.status, headers: answer.headers, data: type.includes('json') ? await answer.json() : Buffer.from(await answer.arrayBuffer()) }
  }
  get = (path: string) => this.ask('GET', path)
  post = (path: string, body: unknown = {}) => this.ask('POST', path, body)
  put = (path: string, body: unknown = {}) => this.ask('PUT', path, body)
  patch = (path: string, body: unknown = {}) => this.ask('PATCH', path, body)
  del = (path: string) => this.ask('DELETE', path)
}

let number = 0
async function join(name = 'Alex Rivera') {
  const person = new Person(`person${++number}@example.com`)
  const answer = await person.post('/api/auth/register', { name, email: person.email, password: PASSWORD })
  expect(answer.status).toBe(201)
  return Object.assign(person, { id: answer.data.me.id as number })
}
async function admin() {
  const person = new Person('admin@example.com')
  expect((await person.post('/api/auth/login', { email: person.email, password: 'Harbor-Lantern-42' })).status).toBe(200)
  return person
}
/** A mailbox as it is stored, without a mail server behind it. */
async function mailbox(userId: number, email: string) {
  const { encrypt } = await import('../server/lib/crypto.ts')
  return db.insert('mail_accounts', { user_id: userId, provider: 'custom', email, username: email, secret: encrypt('Mailbox-Secret-77'), imap_host: 'imap.studio.example', imap_port: 993, smtp_host: 'smtp.studio.example', smtp_port: 465, color: '#ff5d4d' })
}

/** A secret as it looks to a site that lost the key it was locked with. */
function lockedElsewhere(plain: string) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', crypto.randomBytes(32), iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return 'v1.' + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
}

describe.skipIf(!inject('database'))('the server', () => {
  beforeAll(async () => {
    ;({ db } = await import('../server/db/index.ts'))
    ;({ codeAt } = await import('../server/lib/totp.ts'))
    const { prepare } = await import('../server/setup.ts')
    const { createApp } = await import('../server/app.ts')
    expect((await prepare()).firstAdmin).toEqual({ email: 'admin@example.com', password: null })
    // A second start finds everything in place.
    expect((await prepare()).firstAdmin).toBeNull()
    server = createApp(null).listen(0, '127.0.0.1')
    await new Promise((resolve) => server.once('listening', resolve))
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    server?.closeAllConnections()
    server?.close()
    await (await import('../server/db/index.ts')).pool.end()
  })

  describe('signing in', () => {
    it('works with the right password only', async () => {
      const alex = await join()
      const other = new Person()
      expect((await other.post('/api/auth/login', { email: alex.email, password: 'wrong' })).data.error.code).toBe('wrong_password')
      expect((await other.post('/api/auth/login', { email: 'nobody@example.com', password: PASSWORD })).data.error.code).toBe('wrong_password')
      const good = await other.post('/api/auth/login', { email: alex.email.toUpperCase(), password: PASSWORD })
      expect(good.data.me.email).toBe(alex.email)
      expect(good.headers.getSetCookie()[0]).toMatch(/HttpOnly.*SameSite=Lax/i)
      expect((await other.post('/api/auth/logout')).status).toBe(200)
      expect((await other.get('/api/auth/me')).data.me).toBeNull()
      expect((await alex.post('/api/auth/register', { name: 'Twin', email: alex.email, password: PASSWORD })).data.error.fields.email).toMatch(/already/)
    })

    it('stops guessing', async () => {
      const alex = await join()
      const thief = new Person()
      const codes = []
      for (let i = 0; i < 9; i++) codes.push((await thief.post('/api/auth/login', { email: alex.email, password: `guess-${i}` })).status)
      expect(codes).toEqual([401, 401, 401, 401, 401, 401, 401, 401, 429])
    })

    it('asks for a second step, and takes each code once', async () => {
      const alex = await join()
      const secret = (await alex.post('/api/me/two-factor/setup')).data.secret.replaceAll(' ', '')
      const step = Math.floor(Date.now() / 30_000)
      const enabled = await alex.post('/api/me/two-factor/enable', { code: codeAt(secret, step - 1) })
      expect(enabled.status).toBe(200)
      const recovery: string[] = enabled.data.recoveryCodes
      expect(recovery).toHaveLength(10)

      const phone = new Person()
      const start = async () => (await phone.post('/api/auth/login', { email: alex.email, password: PASSWORD })).data
      const first = await start()
      expect(first.me).toBeUndefined()
      expect((await phone.get('/api/accounts')).status).toBe(401)
      expect((await phone.post('/api/auth/login/verify', { challenge: first.challenge, code: '000000' })).status).toBe(422)
      expect((await phone.post('/api/auth/login/verify', { challenge: first.challenge, code: codeAt(secret, step) })).data.me.twoFactor).toBe(true)
      expect((await phone.post('/api/auth/login/verify', { challenge: first.challenge, code: codeAt(secret, step + 1) })).status).toBe(410)

      const second = await start()
      expect((await phone.post('/api/auth/login/verify', { challenge: second.challenge, code: codeAt(secret, step) })).status).toBe(422)
      expect((await phone.post('/api/auth/login/verify', { challenge: second.challenge, code: recovery[0] })).data.recoveryCodesLeft).toBe(recovery.length - 1)
      const third = await start()
      expect((await phone.post('/api/auth/login/verify', { challenge: third.challenge, code: recovery[0] })).status).toBe(422)
    })

    it('changes the password through a link that works once', async () => {
      const [alex, boss] = [await join(), await admin()]
      const made = await boss.post(`/api/admin/users/${alex.id}/password`, { how: 'link' })
      const token = made.data.url.split('/reset/')[1]!
      const guest = new Person()
      expect((await guest.get(`/api/auth/reset/${token}`)).status).toBe(200)
      expect((await guest.post('/api/auth/reset', { token, password: 'short' })).status).toBe(422)
      expect((await guest.post('/api/auth/reset', { token, password: 'copper-window-58' })).status).toBe(200)
      expect((await guest.post('/api/auth/reset', { token, password: 'copper-window-59' })).data.error.code).toBe('reset_expired')
      expect((await alex.get('/api/accounts')).status).toBe(401)
      expect((await new Person().post('/api/auth/login', { email: alex.email, password: 'copper-window-58' })).status).toBe(200)
    })
  })

  describe('requests from elsewhere', () => {
    it('cannot change anything', async () => {
      const alex = await join()
      expect((await alex.ask('POST', '/api/auth/logout', undefined, { 'X-Requested-With': '' })).status).toBe(403)
      expect((await alex.ask('POST', '/api/auth/logout', undefined, { Origin: 'https://evil.example' })).status).toBe(403)
      expect((await alex.get('/api/auth/me')).data.me.id).toBe(alex.id)
    })

    it('cannot sign in with a broken cookie', async () => {
      const stranger = new Person()
      for (const value of ['%', '%E0%A4%A', 'x'.repeat(5000), "' OR 1=1 --"]) {
        stranger.cookies.set('np_sid', value)
        expect((await stranger.get('/api/accounts')).status).toBe(401)
      }
    })
  })

  describe('each person', () => {
    it('sees and changes only what is theirs', async () => {
      const [alex, eve] = [await join(), await join('Eve')]
      const template = (await alex.post('/api/templates', { name: 'Mine', html: '<p>Hi</p>', source: 'html' })).data.id
      const draft = (await alex.post('/api/mail/drafts', { subject: 'Secret plan', html: '<p>x</p>' })).data.id
      const form = new FormData()
      form.set('file', new Blob(['private']), 'a.txt')
      const upload = (await alex.ask('POST', '/api/uploads', form)).data.id
      const account = await mailbox(alex.id, `box${alex.id}@studio.example`)
      expect([template, draft, upload].every(Boolean)).toBe(true)
      const paths = [`/api/templates/${template}`, `/api/mail/drafts/${draft}`, `/api/uploads/${upload}`]
      for (const path of paths) expect((await alex.get(path)).status, path).toBe(200)
      for (const path of paths) expect((await eve.get(path)).status, path).toBe(404)
      for (const path of paths) expect((await eve.del(path)).status, path).not.toBe(500)
      expect((await eve.patch(`/api/accounts/${account}`, { displayName: 'Eve' })).status).toBe(404)
      expect((await eve.del(`/api/accounts/${account}`)).status).toBe(404)
      expect((await eve.get(`/api/files?space=m${account}`)).status).toBeGreaterThanOrEqual(403)
      expect((await eve.put(`/api/templates/${template}`, { name: 'Taken', html: '<p>x</p>', source: 'html' })).status).toBe(404)
      for (const path of paths) expect((await alex.get(path)).status, path).toBe(200)
      expect((await eve.get('/api/templates')).data.some((t: { id: number }) => t.id === template)).toBe(false)
    })

    it('never gets a saved mailbox password back', async () => {
      const alex = await join()
      await mailbox(alex.id, `box${alex.id}@studio.example`)
      const list = await alex.get('/api/accounts')
      expect(list.data).toHaveLength(1)
      expect(JSON.stringify(list.data)).not.toMatch(/secret"|v1\.|Mailbox-Secret/)
      expect(await db.value('SELECT secret FROM mail_accounts WHERE user_id = ?', [alex.id])).toMatch(/^v1\./)
    })

    it('has to type the mailbox password again before it goes to another server', async () => {
      const alex = await join()
      const account = await mailbox(alex.id, `box${alex.id}@studio.example`)
      const server = (host: string, security = 'tls') => ({ host, port: 993, security })
      for (const imap of [server('imap.evil.example'), server('imap.studio.example', 'none')]) {
        const answer = await alex.patch(`/api/accounts/${account}`, { imap })
        expect(answer.status).toBe(422)
        expect(JSON.stringify(answer.data.error.fields)).toMatch(/password/)
      }
      expect((await alex.patch(`/api/accounts/${account}`, { displayName: 'Studio' })).data.displayName).toBe('Studio')
    })
  })

  describe('administrators', () => {
    it('are the only ones who reach the admin panel', async () => {
      const alex = await join()
      const guest = new Person()
      for (const path of ['overview', 'activity', 'users', 'accounts', 'verifications', 'templates', 'data', 'data/users', 'data/export.zip', 'settings']) {
        expect((await alex.get(`/api/admin/${path}`)).status, path).toBe(403)
        expect((await guest.get(`/api/admin/${path}`)).status, path).toBe(401)
      }
      expect((await alex.patch(`/api/admin/users/${alex.id}`, { role: 'admin' })).status).toBe(403)
      expect((await alex.patch('/api/me', { name: 'Alex', role: 'admin', status: 'active' })).data?.me?.role ?? 'user').toBe('user')
    })

    it('add, change and delete people', async () => {
      const boss = await admin()
      const made = await boss.post('/api/admin/users', { name: 'Nora Lind', email: 'nora@example.com', password: 'copper-window-58', role: 'user' })
      expect(made.status).toBe(201)
      const id = made.data.user.id
      expect((await boss.patch(`/api/admin/users/${id}`, { name: 'Nora Lindqvist' })).data.name ?? '').toBe('Nora Lindqvist')
      const nora = new Person()
      expect((await nora.post('/api/auth/login', { email: 'nora@example.com', password: 'copper-window-58' })).status).toBe(200)
      expect((await boss.patch(`/api/admin/users/${id}`, { status: 'suspended' })).status).toBe(200)
      expect((await nora.get('/api/accounts')).status).toBe(401)
      expect((await nora.post('/api/auth/login', { email: 'nora@example.com', password: 'copper-window-58' })).data.error.code).toBe('suspended')
      expect((await boss.del(`/api/admin/users/${id}`)).status).toBe(200)
      expect(await db.value('SELECT COUNT(*) FROM users WHERE id = ?', [id])).toBe(0)
    })

    it('cannot remove the last administrator', async () => {
      const boss = await admin()
      const me = (await boss.get('/api/auth/me')).data.me.id
      expect((await boss.patch(`/api/admin/users/${me}`, { role: 'user' })).status).toBeGreaterThanOrEqual(400)
      expect((await boss.del(`/api/admin/users/${me}`)).status).toBeGreaterThanOrEqual(400)
      expect((await boss.get('/api/admin/overview')).status).toBe(200)
    })

    it('see the same number of messages in the total and in the chart', async () => {
      const [alex, boss] = [await join(), await admin()]
      const noted = async () => (await boss.get('/api/admin/overview')).data
      const before = await noted()
      // One message at the very end of the day that just dropped out of the chart, one at the start of its first day.
      for (const [name, when] of [['early', '- INTERVAL 1 SECOND'], ['first', '']])
        await db.run(`INSERT INTO sent_messages (user_id, message_id, from_email, sent_at) VALUES (?, ?, 'alex@studio.example', UTC_DATE() - INTERVAL 29 DAY ${when})`, [alex.id, `<${name}.${alex.id}@studio.example>`])
      const after = await noted()
      expect(after.totals.sent30).toBe(before.totals.sent30 + 1)
      expect(after.previous.sent30).toBe(before.previous.sent30 + 1)
      expect(after.sent).toHaveLength(30)
      expect(after.sent[0].count).toBe(before.sent[0].count + 1)
      expect(after.sent.reduce((sum: number, day: { count: number }) => sum + day.count, 0)).toBe(after.totals.sent30)
      expect((await boss.get(`/api/admin/users/${alex.id}`)).data.sent).toEqual([{ day: after.sent[0].day, count: 1 }])
    })

    it('decide who may join', async () => {
      const boss = await admin()
      const mode = (value: string) => boss.put('/api/admin/settings', { registration: { mode: value, google: true } })
      const sign = (email: string) => new Person().post('/api/auth/register', { name: 'New', email, password: PASSWORD })
      await mode('closed')
      expect((await sign('late@example.com')).status).toBe(403)
      await mode('approval')
      expect((await sign('waiting@example.com')).data).toEqual({ pending: true })
      expect((await new Person().post('/api/auth/login', { email: 'waiting@example.com', password: PASSWORD })).data.error.code).toBe('pending')
      const id = await db.value('SELECT id FROM users WHERE email = ?', ['waiting@example.com'])
      await boss.patch(`/api/admin/users/${id}`, { status: 'active' })
      expect((await new Person().post('/api/auth/login', { email: 'waiting@example.com', password: PASSWORD })).status).toBe(200)
      await mode('open')
    })

    it('give and take the blue tick', async () => {
      const [alex, boss] = [await join('Alex Rivera'), await admin()]
      const account = await mailbox(alex.id, `tick${alex.id}@studio.example`)
      const form = new FormData()
      for (const [key, value] of Object.entries({ accountId: String(account), fullName: 'Rivera Studio', category: 'Business', website: 'https://studio.example', reason: 'We are the studio behind this address.' })) form.set(key, value)
      form.append('documents', new Blob([Buffer.from('%PDF-1.4 test')], { type: 'application/pdf' }), 'papers.pdf')
      const asked = await alex.ask('POST', '/api/verification', form)
      expect(asked.status, JSON.stringify(asked.data)).toBe(201)
      const request = (await boss.get('/api/admin/verifications')).data.items.find((r: { accountId: number }) => r.accountId === account)
      expect((await alex.post(`/api/admin/verifications/${request.id}/approve`)).status).toBe(403)
      expect((await boss.post(`/api/admin/verifications/${request.id}/approve`)).status).toBe(200)
      expect((await alex.get('/api/accounts')).data[0].verified).toBeTruthy()
      const code = await db.value<string>('SELECT verified_code FROM mail_accounts WHERE id = ?', [account])
      expect((await new Person().get(`/api/public/verified/${code}`)).data).toMatchObject({ valid: true, email: `tick${alex.id}@studio.example`, name: 'Rivera Studio' })
      expect((await boss.del(`/api/admin/accounts/${account}/verify`)).status).toBe(200)
      expect((await alex.get('/api/accounts')).data[0].verified).toBeFalsy()
      expect((await new Person().get(`/api/public/verified/${code}`)).data.valid).toBe(false)
    })

    it('export everything except secrets', async () => {
      const [alex, boss] = [await join('=HYPERLINK("https://evil.example")'), await admin()]
      await mailbox(alex.id, `export${alex.id}@studio.example`)
      await alex.post('/api/me/two-factor/setup')
      await alex.post('/api/mail/drafts', { subject: 'Topic nobody else should read', html: '<p>Words nobody else should read</p>' })
      const zip = await boss.get('/api/admin/data/export.zip')
      const files = Object.entries(unzipSync(zip.data)).map(([name, data]) => [name, strFromU8(data)] as const)
      expect(files.length).toBeGreaterThanOrEqual(23)
      for (const [name, text] of files) expect(text, name).not.toMatch(/scrypt\$|v1\.[\w-]{20}|Mailbox-Secret|nobody else should read|only-for-tests/)
      const users = Object.fromEntries(files)['csv/users.csv']!
      expect(users).toContain(alex.email)
      // Text that a spreadsheet would run as a formula is made harmless.
      expect(users).toContain(`"'=HYPERLINK(""https://evil.example"")"`)
    })
  })

  describe('a site that moved without its key', () => {
    it('stays open and says what has to be entered again', async () => {
      const { loadSettings } = await import('../server/lib/settings.ts')
      const secret = lockedElsewhere('x')
      await db.run('INSERT INTO settings (name, value) VALUES (?, ?), (?, ?)', [
        'smtp', JSON.stringify({ host: 'smtp.studio.example', port: 465, security: 'tls', user: 'hello@studio.example', from: '', secret }),
        'google', JSON.stringify({ clientId: 'client.example', secret }),
      ])
      await loadSettings()
      try {
        const [boss, alex] = [await admin(), await join()]
        expect((await new Person().get('/api/public/settings')).data).toMatchObject({ passwordResetByEmail: false, googleConnected: false })
        const { smtp, google } = (await boss.get('/api/admin/settings')).data.private
        expect(smtp).toMatchObject({ host: 'smtp.studio.example', user: 'hello@studio.example', hasPassword: false })
        expect(google).toMatchObject({ clientId: 'client.example', hasSecret: false })

        const account = await mailbox(alex.id, `box${alex.id}@studio.example`)
        await db.run('UPDATE mail_accounts SET secret = ? WHERE id = ?', [secret, account])
        const test = await alex.post(`/api/accounts/${account}/test`)
        expect(test.data.error).toMatchObject({ code: 'mail_auth', message: expect.stringMatching(/Enter the password again/) })
        expect((await alex.get('/api/accounts')).data[0].status).toBe('auth_error')
        expect((await alex.patch(`/api/accounts/${account}`, { username: 'other' })).data.error.fields.password).toMatch(/again/)
        await db.run("UPDATE mail_accounts SET auth_type = 'oauth', provider = 'gmail' WHERE id = ?", [account])
        expect((await alex.post(`/api/accounts/${account}/test`)).data.error.code).toBe('google_expired')
        expect((await alex.del(`/api/accounts/${account}`)).status).toBe(200)
      } finally {
        await db.run("DELETE FROM settings WHERE name IN ('smtp', 'google')")
        await loadSettings()
      }
    })

    it('still lets people in with a recovery code', async () => {
      const alex = await join()
      const code = (await alex.post('/api/me/two-factor/setup')).data.secret.replaceAll(' ', '')
      const now = Math.floor(Date.now() / 30_000)
      const { recoveryCodes } = (await alex.post('/api/me/two-factor/enable', { code: codeAt(code, now - 1) })).data
      await db.run('UPDATE users SET totp_secret = ? WHERE id = ?', [lockedElsewhere(code), alex.id])
      const phone = new Person()
      const { challenge } = (await phone.post('/api/auth/login', { email: alex.email, password: PASSWORD })).data
      const refused = await phone.post('/api/auth/login/verify', { challenge, code: codeAt(code, now) })
      expect(refused.status).toBe(422)
      expect(refused.data.error.fields.code).toMatch(/recovery code/)
      expect((await phone.post('/api/auth/login/verify', { challenge, code: recoveryCodes[0] })).data.me.id).toBe(alex.id)
    })
  })

  describe('settings', () => {
    it('reach everyone, but keep the way back open', async () => {
      const boss = await admin()
      const before = (await boss.get('/api/admin/settings')).data.site
      await boss.put('/api/admin/settings', { brand: { ...before.brand, name: 'Studio Mail', accent: '#15b79a' } })
      expect((await new Person().get('/api/public/settings')).data.brand).toMatchObject({ name: 'Studio Mail', accent: '#15b79a' })
      const hidden = before.nav.admin.map((item: { key: string }) => ({ ...item, hidden: item.key === 'settings' }))
      expect((await boss.put('/api/admin/settings', { nav: { ...before.nav, admin: hidden } })).status).toBe(400)
      expect((await boss.put('/api/admin/settings', { brand: { ...before.brand, accent: 'red;}' } })).status).toBe(422)
      await boss.put('/api/admin/settings', { brand: before.brand })
    })

    it('refuse HTML that would keep the server busy, and go on', async () => {
      const alex = await join()
      const html = '<div>'.repeat(200_000)
      const answer = await alex.post('/api/templates', { name: 'Deep', html, source: 'html' })
      expect(answer.status).toBe(422)
      expect(answer.data.error.code).toBe('too_complex')
      expect((await alex.post('/api/templates', { name: 'Flat', html: '<p onclick="x()">Hi</p>', source: 'html' })).data.html).toBe('<p>Hi</p>')
    })

    it('start with the ready-made templates', async () => {
      const alex = await join()
      const list = (await alex.get('/api/templates')).data as { owner: string; id: number }[]
      expect(list.filter((t) => t.owner === 'library').length).toBeGreaterThanOrEqual(12)
      const copy = await alex.post(`/api/templates/${list[0]!.id}/duplicate`)
      expect(copy.data.owner).toBe('me')
      expect((await alex.put(`/api/templates/${list[0]!.id}`, { name: 'Taken', html: '<p>x</p>', source: 'html' })).status).toBeGreaterThanOrEqual(403)
    })
  })
})
