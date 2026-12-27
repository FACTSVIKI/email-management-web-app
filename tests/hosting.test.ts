import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { fromAddress, intoAddress } from '@/lib/address'
import { readConfig, writeConfig } from '../server/hosted/config-file.ts'
import { keepOutOtherRules } from '../server/hosted/web-folder.ts'
import { fileHeaders } from '../server/lib/files.ts'
import { jsonBody, unwrap } from '../server/lib/transport.ts'
import { answerError } from '../server/web.ts'
import { eitherWay } from '../server/mail/verify.ts'
import { dashed, fromHex, isPlain, toHex, undashing } from '../shared/transport.ts'

/** What makes the app work behind the firewalls and limits of shared hosting. */

const bytes = (text: string) => new TextEncoder().encode(text)

/** Sends bytes through the marking and back, cut into pieces the way a network does it. */
async function throughTheForm(content: Uint8Array, piece: number): Promise<{ sent: string; arrived: Uint8Array }> {
  const marked = (await dashed(new Blob([content as BlobPart]))) ?? new Blob([content as BlobPart])
  const sent = new Uint8Array(await marked.arrayBuffer())
  const clean = undashing()
  const out: number[] = []
  for (let at = 0; at < sent.length; at += piece) out.push(...clean(sent.subarray(at, at + piece)))
  return { sent: new TextDecoder('latin1').decode(sent), arrived: Uint8Array.from(out) }
}

describe('files with lines that start with dashes', () => {
  it.each([
    ['a certificate', '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n'],
    ['a signature line', 'Hello\r\n-- \r\nAlex\r\n'],
    ['one that is marked already', '- -----BEGIN PGP MESSAGE-----\n- - item\n--x\n'],
    ['a dash at the very end', 'a\n--\n-'],
    ['nothing but dashes', '--\n--\n--'],
    ['empty lines around them', '\n\n--\n\n-\n\n'],
  ])('arrive unchanged: %s', async (_what, text) => {
    for (const piece of [1, 2, 3, 5, 1000]) {
      const { sent, arrived } = await throughTheForm(bytes(text), piece)
      expect(new TextDecoder().decode(arrived)).toBe(text)
      expect(sent).not.toMatch(/(^|\n)--/)
    }
  })

  it('are left as they are when there is nothing to mark', async () => {
    expect(await dashed(new Blob(['- a list\n- of things\nand a -- in the middle']))).toBeNull()
    expect(await dashed(new Blob([]))).toBeNull()
  })

  it('may be longer than one piece', async () => {
    const line = `--${'x'.repeat(1021)}\n`
    const text = line.repeat(Math.ceil((4 * 1024 * 1024 + 3000) / line.length))
    const marked = await dashed(new Blob([text]))
    const clean = undashing()
    const decoder = new TextDecoder()
    let arrived = ''
    for (let at = 0; at < marked!.size; at += 65_536) arrived += decoder.decode(clean(new Uint8Array(await marked!.slice(at, at + 65_536).arrayBuffer())), { stream: true })
    expect(arrived === text).toBe(true)
  })
})

describe('words in an address', () => {
  it.each(['invoice', 'alex@example.com', '', "it's 100% <b>", '-- drop', '_already', 'Grüße 🎉', 'select all from', 'a+b&c=d#e'])('come back unchanged: %s', (text) => {
    expect(fromAddress(new URLSearchParams(`q=${intoAddress(text)}`).get('q'))).toBe(text)
    expect(intoAddress(text)).toMatch(/^[\w.@~:-]*$/)
  })

  it('stay readable when they are harmless', () => {
    expect(intoAddress('invoice')).toBe('invoice')
    expect(isPlain('d2:0B--x')).toBe(false)
    expect(fromHex(toHex('Zürich'))).toBe('Zürich')
    expect(fromAddress(null)).toBe('')
  })
})

describe('requests that travel in disguise', () => {
  let base = ''
  let close = () => {}
  beforeAll(async () => {
    const app = express()
    app.use(unwrap)
    app.use(jsonBody(0.001))
    app.use((req, res) => void res.json({ method: req.method, path: req.path, query: req.query, body: req.body }))
    app.use(answerError)
    const server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    close = () => server.close()
  })
  afterAll(() => close())
  const ask = async (address: string, init: RequestInit = {}) => {
    const answer = await fetch(base + address, init)
    return { status: answer.status, data: (await answer.json()) as any }
  }
  const form = (text: string) => {
    const data = new FormData()
    data.append('data', new Blob([text]), 'data')
    return data
  }

  it('are what they stand for', async () => {
    const said = { html: `<script>1</script> ' OR 1=1 --`, n: 1 }
    const put = await ask('/thing', { method: 'POST', headers: { 'X-Nightpost-Method': 'PUT', 'X-Nightpost-Body': 'json' }, body: form(JSON.stringify(said)) })
    expect(put.data).toMatchObject({ method: 'PUT', path: '/thing', body: said })
    const search = await ask(`/list?_=${toHex(JSON.stringify({ q: 'union select & more', page: '2' }))}`)
    expect(search.data).toMatchObject({ method: 'GET', query: { q: 'union select & more', page: '2' } })
  })

  it('can also be plain ones', async () => {
    expect((await ask('/a?x=1', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"b":2}' })).data).toMatchObject({ method: 'PATCH', query: { x: '1' }, body: { b: 2 } })
    expect((await ask('/a', { method: 'DELETE' })).data.body).toEqual({})
  })

  it('cannot turn into anything unexpected', async () => {
    expect((await ask('/a', { method: 'POST', headers: { 'X-Nightpost-Method': 'TRACE' } })).data.method).toBe('POST')
    expect((await ask('/a', { headers: { 'X-Nightpost-Method': 'DELETE' } })).data.method).toBe('GET')
    expect((await ask('/a?_=zz')).status).toBe(400)
    expect((await ask('/a', { method: 'POST', headers: { 'X-Nightpost-Body': 'json' }, body: form('{broken') })).status).toBe(400)
    expect((await ask('/a', { method: 'POST', headers: { 'X-Nightpost-Body': 'json' }, body: form(JSON.stringify('x'.repeat(5000))) })).status).toBe(413)
  })
})

describe('files that people open', () => {
  it('never look like a page or a program to a firewall or a browser', () => {
    for (const mime of ['text/plain', 'text/html', 'text/csv', 'image/svg+xml']) {
      const headers = fileHeaders('file', mime, true)
      expect(headers['Content-Disposition'], mime).toMatch(/^attachment/)
      if (mime.startsWith('text/')) expect(headers['Content-Type'], mime).toBe('application/octet-stream')
    }
    expect(fileHeaders('a.pdf', 'application/pdf', true)['Content-Disposition']).toMatch(/^inline/)
  })
})

describe('a full disk', () => {
  it('is called by its name', async () => {
    const app = express()
    app.get('/', () => {
      throw Object.assign(new Error('write'), { code: 'EDQUOT' })
    })
    app.use(answerError)
    const server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    const answer = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    expect(answer.status).toBe(507)
    expect(((await answer.json()) as any).error.code).toBe('storage_full')
    server.close()
  })
})

describe('sending mail where only one port is open', () => {
  const tls = { host: 'smtp.example.com', port: 465, security: 'tls' as const }
  const startTls = { host: 'smtp.example.com', port: 587, security: 'starttls' as const }
  const closed = Object.assign(new Error('refused'), { command: 'CONN', code: 'ESOCKET' })

  it('uses the other one and says so', async () => {
    const work = async (server: { port: number }) => {
      if (server.port === 465) throw closed
      return 'sent'
    }
    expect(await eitherWay(tls, work)).toEqual({ result: 'sent', server: startTls })
    expect(await eitherWay(startTls, work)).toEqual({ result: 'sent', server: startTls })
  })

  it('never sends twice after a server was reached', async () => {
    let tries = 0
    const late = Object.assign(new Error('gone'), { command: 'DATA', code: 'ECONNECTION' })
    await expect(eitherWay(tls, async () => { tries++; throw late })).rejects.toBe(late)
    expect(tries).toBe(1)
  })

  it('reports the first problem when both are closed', async () => {
    const second = Object.assign(new Error('also refused'), { command: 'CONN' })
    await expect(eitherWay(tls, async (server) => { throw server.port === 465 ? closed : second })).rejects.toBe(closed)
  })

  it('leaves unusual ports alone', async () => {
    let tries = 0
    await expect(eitherWay({ host: 'mail.example.com', port: 2525, security: 'none' }, async () => { tries++; throw closed })).rejects.toBe(closed)
    expect(tries).toBe(1)
  })
})

describe('rules of other websites on the same account', () => {
  const wordpress = '# BEGIN WordPress\nRewriteEngine On\nRewriteCond %{REQUEST_FILENAME} !-f\nRewriteRule . /index.php [L]\n# END WordPress\n'
  const homes: string[] = []
  afterAll(() => homes.forEach((home) => fs.rmSync(home, { recursive: true })))

  /** An account with the app in it. "files" are paths below its home. */
  function account(files: Record<string, string>) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'))
    homes.push(home)
    const root = path.join(home, 'nightpost')
    fs.mkdirSync(root)
    fs.mkdirSync(path.join(home, 'other-app'))
    const put = (name: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true })
      fs.writeFileSync(path.join(home, name), text.replaceAll('HOME', home), 'latin1')
    }
    for (const [name, text] of Object.entries(files)) put(name, text)
    return { home, put, run: () => keepOutOtherRules(root, home), read: (name: string) => fs.readFileSync(path.join(home, name), 'latin1') }
  }
  const block = (app = 'nightpost') => `\n# DO NOT REMOVE. CLOUDLINUX PASSENGER CONFIGURATION BEGIN\nPassengerAppRoot "HOME/${app}"\nPassengerBaseURI "/"\n# DO NOT REMOVE. CLOUDLINUX PASSENGER CONFIGURATION END\n`
  const mine = 'public_html/inbox.example.com/.htaccess'

  it('are switched off in the folder of the app, and only there', () => {
    const { home, run, read } = account({ 'public_html/.htaccess': wordpress, [mine]: `# caf\xe9${block()}`, 'public_html/shop/.htaccess': block('other-app') })
    fs.chmodSync(path.join(home, mine), 0o640)
    const before = read(mine)
    run()
    expect(read(mine)).toMatch(/^# Nightpost.*\n<IfModule mod_rewrite.c>\n {2}RewriteEngine Off\n<\/IfModule>\n/)
    expect(read(mine).endsWith(before)).toBe(true)
    expect(fs.statSync(path.join(home, mine)).mode & 0o777).toBe(0o640)
    expect(read('public_html/.htaccess')).toBe(wordpress)
    expect(read('public_html/shop/.htaccess')).not.toContain('RewriteEngine')
    const after = read(mine)
    run()
    expect(read(mine)).toBe(after)
    expect(fs.readdirSync(path.join(home, 'public_html/inbox.example.com'))).toEqual(['.htaccess'])
  })

  it('are kept out even before the main website has any', () => {
    const { run, read } = account({ [mine]: block() })
    run()
    expect(read(mine)).toContain('RewriteEngine Off')
  })

  it('change nothing in a folder of its own, unless there are rules above it', () => {
    const own = 'inbox.example.com/.htaccess'
    const { put, run, read } = account({ 'public_html/.htaccess': wordpress, [own]: block() })
    const before = read(own)
    run()
    expect(read(own)).toBe(before)
    put('.htaccess', wordpress)
    run()
    expect(read(own)).toContain('RewriteEngine Off')
  })

  it('respect what someone wrote there on purpose', () => {
    const { run, read } = account({ 'public_html/.htaccess': wordpress, [mine]: `RewriteEngine On\nRewriteRule ^old$ /new [R]\n${block()}` })
    const before = read(mine)
    run()
    expect(read(mine)).toBe(before)
  })

  it('are found in any folder through the list that cPanel keeps', () => {
    const deep = 'public_html/sites/a/inbox/.htaccess'
    const { run, read } = account({ [deep]: block(), '.cl.selector/htaccess_cache': '[HOME/public_html/sites/a/inbox]\nhtaccess_list = HOME/gone/.htaccess,HOME/public_html/sites/a/inbox/.htaccess\n\n' })
    run()
    expect(read(deep)).toContain('RewriteEngine Off')
  })

  it('leave the file whole when it can’t be written', () => {
    const { home, run, read } = account({ [mine]: block() })
    fs.mkdirSync(path.join(home, `${mine}.next`))
    const before = read(mine)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    run()
    expect(log).toHaveBeenCalledOnce()
    log.mockRestore()
    expect(read(mine)).toBe(before)
  })
})

describe('the settings file', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nightpost-config-')), 'config.txt')
  afterAll(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }))

  it('keeps every sign of a password', () => {
    const DB_PASSWORD = `Zeit--und;Raum'5"#=% \\n $HOME`
    writeConfig(file, { DB_NAME: 'me_mail', DB_USER: 'me_mail', DB_PASSWORD })
    expect(readConfig(file)).toEqual({ DB_NAME: 'me_mail', DB_USER: 'me_mail', DB_PASSWORD })
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    writeConfig(file, { DB_PASSWORD: 'new' })
    expect(readConfig(file)).toMatchObject({ DB_NAME: 'me_mail', DB_PASSWORD: 'new' })
  })

  it('can be edited with any editor', () => {
    fs.writeFileSync(file, '\ufeff# note\r\nDB_NAME = me_mail\r\n\r\n  DB_USER=me\r\nnot a setting\r\n#DB_HOST=x\r\n')
    expect(readConfig(file)).toEqual({ DB_NAME: 'me_mail', DB_USER: 'me' })
    expect(readConfig(`${file}.none`)).toEqual({})
  })
})
