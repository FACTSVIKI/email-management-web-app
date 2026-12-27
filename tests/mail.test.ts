import { describe, expect, it } from 'vitest'
import { readAutoconfig } from '../server/mail/discover.ts'
import { accountInput, messageInput } from '../server/mail/input.ts'
import { isMicrosoft, knownDomains, presets, providerForDomain } from '../server/mail/providers.ts'
import { decodeCharset, describeParts, passedChecks, snippetFrom, toAddresses } from '../server/mail/structure.ts'
import { toJson } from '../server/db/index.ts'
import { fileHeaders, safeName } from '../server/lib/files.ts'
import { cut } from '../server/lib/text.ts'
import { email } from '../server/lib/validate.ts'
import { isEmail, parsePeople } from '@/lib/people'

describe('the servers a domain announces', () => {
  const server = (kind: string, type: string, host: string, port: number, socket: string) => `<${kind}Server type="${type}"><hostname>${host}</hostname><port>${port}</port><socketType>${socket}</socketType><username>%EMAILADDRESS%</username></${kind}Server>`
  const file = (...servers: string[]) => `<?xml version="1.0"?><clientConfig version="1.1"><emailProvider id="x"><domain>studio.example</domain><!-- ${server('incoming', 'imap', 'old.studio.example', 1, 'SSL')} -->${servers.join('\n')}</emailProvider></clientConfig>`

  it('are read from its configuration file, the safest first', () => {
    const xml = file(server('incoming', 'pop3', 'pop.%EMAILDOMAIN%', 995, 'SSL'), server('incoming', 'imap', 'a.studio.example', 143, 'STARTTLS'), server('incoming', 'imap', 'IMAP.%EMAILDOMAIN%', 993, 'SSL'), server('outgoing', 'smtp', 'smtp.studio.example', 587, 'STARTTLS'))
    expect(readAutoconfig(xml, 'hi@studio.example')).toEqual({ imap: { host: 'imap.studio.example', port: 993, security: 'tls' }, smtp: { host: 'smtp.studio.example', port: 587, security: 'starttls' }, username: 'hi@studio.example' })
  })

  it('are not made up from broken files', () => {
    for (const xml of ['', '<html>Not found</html>', file(server('incoming', 'imap', 'a.example', 993, 'SSL')), file(server('incoming', 'imap', 'bad host', 993, 'SSL'), server('outgoing', 'smtp', 's.example', 465, 'SSL')), '<incomingServer type="imap">'.repeat(2000), '</incomingServer>'.repeat(3000)]) expect(readAutoconfig(xml, 'hi@studio.example')).toBeNull()
  })
})

describe('which service an address belongs to', () => {
  it.each([['gmail.com', 'gmail'], ['googlemail.com', 'gmail'], ['yahoo.com', 'yahoo'], ['yahoo.co.uk', 'yahoo'], ['ymail.com', 'yahoo'], ['yandex.com', 'yandex'], ['yandex.com.tr', 'yandex'], ['ya.ru', 'yandex'], ['yahoo.co.jp', null], ['gmail.com.evil.example', null], ['notgmail.com', null], ['riverastudio.com', null]])('%s is %s', (domain, provider) => {
    expect(providerForDomain(domain)).toBe(provider)
  })

  it('knows the servers, always encrypted', () => {
    expect([presets.gmail.imap.host, presets.gmail.smtp.host]).toEqual(['imap.gmail.com', 'smtp.gmail.com'])
    expect([presets.yahoo.imap.host, presets.yahoo.smtp.host]).toEqual(['imap.mail.yahoo.com', 'smtp.mail.yahoo.com'])
    expect([presets.yandex.imap.host, presets.yandex.smtp.host]).toEqual(['imap.yandex.com', 'smtp.yandex.com'])
    for (const preset of [...Object.values(presets), ...Object.values(knownDomains)]) for (const server of [preset.imap, preset.smtp]) expect(server.security).not.toBe('none')
    expect([isMicrosoft('outlook.com'), isMicrosoft('hotmail.co.uk'), isMicrosoft('outlook.example')].join()).toBe('true,true,true')
    expect(isMicrosoft('myoutlook.com')).toBe(false)
  })
})

describe('addresses', () => {
  it.each(['a@b.co', 'first.last+tag@sub.example.com', 'müller@exämple.de', "o'neil@example.com", 'x@xn--exmple-cua.com'])('accepts %s', (value) => {
    expect(email.safeParse(value).success).toBe(true)
    expect(isEmail(value)).toBe(true)
  })
  it.each(['', 'a', 'a@b', 'a@b.', 'a b@c.de', '<a@b.co>', 'a@b.co,c@d.ef', 'a@b.co/../x', 'a@b.co?x=1', 'a@-b.co', `${'x'.repeat(200)}@b.co`])('refuses "%s"', (value) => {
    expect(email.safeParse(value).success).toBe(false)
  })

  it('are read the way people paste them', () => {
    expect(parsePeople('Mina Halden <Mina@Halden.example>, "Weber, Jonas" <jonas@weber.example>; tom@lights.example\nnobody')).toEqual({
      people: [{ name: 'Mina Halden', email: 'mina@halden.example' }, { name: 'Weber, Jonas', email: 'jonas@weber.example' }, { name: '', email: 'tom@lights.example' }],
      rest: 'nobody',
    })
    expect(parsePeople('a@b.co c@d.ef').people).toHaveLength(2)
    expect(parsePeople('"Weber, Jonas <jonas@weber.example>, tom@lights.example')).toEqual({ people: [{ name: 'Jonas', email: 'jonas@weber.example' }, { name: '', email: 'tom@lights.example' }], rest: '"Weber' })
    const long = Array.from({ length: 5000 }, (_, i) => `"Person, ${i}" <p${i}@example.com>`).join(', ')
    const start = performance.now()
    expect(parsePeople(long).people).toHaveLength(5000)
    expect(performance.now() - start).toBeLessThan(1500)
    expect(toAddresses([{ name: '"Eve"', address: ' Eve@X.example ' }, { name: 'none' }])).toEqual([{ name: 'Eve', email: 'eve@x.example' }])
  })
})

describe('what may be sent to the server', () => {
  it('needs both servers for a domain of your own', () => {
    const result = accountInput.safeParse({ provider: 'custom', email: 'hello@studio.example', password: 'x' })
    expect(result.error?.issues.map((i) => i.path.join('.'))).toEqual(['imap.host', 'smtp.host'])
    const server = { host: 'Mail.Studio.example', port: '993', security: 'tls' }
    expect(accountInput.parse({ provider: 'custom', email: 'Hello@Studio.example', password: 'x', imap: server, smtp: server })).toMatchObject({ email: 'hello@studio.example', imap: { host: 'mail.studio.example', port: 993 } })
    expect(accountInput.safeParse({ provider: 'custom', email: 'hello@studio.example', password: 'x', imap: { ...server, host: 'https://mail/' }, smtp: server }).success).toBe(false)
  })

  it('has limits', () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ email: `p${i}@example.com` }))
    expect(messageInput.safeParse({ to: many }).success).toBe(false)
    expect(messageInput.safeParse({ to: many.slice(1) }).success).toBe(true)
    expect(messageInput.safeParse({ to: [{ email: 'a@b.co\r\nBcc: x@y.zz' }] }).success).toBe(false)
  })
})

describe('the parts of a message', () => {
  it('are sorted into text, pictures in the text and files', () => {
    const parts = describeParts({
      type: 'multipart/mixed',
      childNodes: [
        { type: 'multipart/related', childNodes: [
          { type: 'multipart/alternative', childNodes: [{ part: '1.1.1', type: 'text/plain', size: 10 }, { part: '1.1.2', type: 'text/html', size: 20, encoding: 'quoted-printable', parameters: { charset: 'ISO-8859-1' } }] },
          { part: '1.2', type: 'image/png', id: '<logo@x>', size: 100, encoding: 'base64' },
        ] },
        { part: '2', type: 'application/octet-stream', disposition: 'attachment', dispositionParameters: { filename: '../Offer.pdf' }, size: 1000, encoding: 'base64' },
        { part: '3', type: 'message/rfc822', envelope: { subject: 'Older one' }, size: 50 },
        { part: '4', type: 'application/pgp-signature', size: 5 },
      ],
    } as never)
    expect(parts.segments).toEqual([{ text: expect.objectContaining({ part: '1.1.1' }), html: expect.objectContaining({ part: '1.1.2', charset: 'iso-8859-1' }) }])
    expect(parts.files.map((f) => [f.part, f.name, f.mime, f.inline, f.cid])).toEqual([['1.2', 'image.png', 'image/png', true, 'logo@x'], ['2', 'Offer.pdf', 'application/pdf', false, null], ['3', 'Older one.eml', 'message/rfc822', false, null]])
  })

  it('give a short preview, even when the text is cut in the middle of a letter', () => {
    const part = (encoding: string, charset = 'utf-8') => ({ part: '1', size: 1, encoding, charset })
    expect(snippetFrom(Buffer.from('Gr=C3=BC=C3=9Fe=\r\n aus K=C3'), part('quoted-printable'), false)).toBe('Grüße aus K')
    expect(snippetFrom(Buffer.from(Buffer.from('Grüße aus Köln').toString('base64').slice(0, 14)), part('base64'), false)).toBe('Grüße a')
    expect(snippetFrom(Buffer.from([0x47, 0x72, 0xfc, 0xdf]), part('8bit', 'iso-8859-1'), false)).toBe('Grüß')
    expect(snippetFrom(Buffer.from('<style>p{}</style><p>One</p><p>Two &amp; three</p><a hr'), part('7bit'), true)).toBe('One Two & three')
    // A long address says nothing in a list, and takes the bracket around it along.
    expect(snippetFrom(Buffer.from(`Verified address [https://post.example/verified/${'a'.repeat(40)}] Bye (https://a.example/1)`), part('7bit'), false)).toBe('Verified address Bye (https://a.example/1)')
    expect(decodeCharset(Buffer.from('x'), 'unknown-charset')).toBe('x')
  })
})

describe('messages at the edge of what is allowed', () => {
  const quick = (work: () => unknown) => {
    const from = performance.now()
    work()
    expect(performance.now() - from).toBeLessThan(500)
  }

  it('never leave half an emoji behind, because MySQL would refuse everything saved with it', () => {
    expect(cut('ab🌊', 3)).toBe('ab')
    expect(cut('ab🌊', 4)).toBe('ab🌊')
    expect(cut('a\ud83c', 9)).toBe('a\ufffd')
    const [person] = toAddresses([{ name: 'a'.repeat(199) + '🌊', address: 'A@Example.com' }])
    expect(person).toEqual({ name: 'a'.repeat(199), email: 'a@example.com' })
    expect(safeName('b'.repeat(195) + '🌊'.repeat(50) + '.pdf')).toBe('b'.repeat(195) + '.pdf')
    expect(safeName('x\udf0a.pdf').isWellFormed()).toBe(true)
    expect(toJson({ name: 'half \ud83c', list: ['\udf0a'], 'typed \\ud83c': 1 })).toBe('{"name":"half \ufffd","list":["\ufffd"],"typed \\\\ud83c":1}')
    expect(fileHeaders('half \ud83c.pdf', 'application/pdf', false)['Content-Disposition']).toContain("UTF-8''half%20%EF%BF%BD.pdf")
  })

  it('are cleaned quickly, however they are made', () => {
    for (const dots of ['.', ' .', '. ', '\u202e.']) quick(() => expect(safeName('x' + dots.repeat(500_000) + 'x.pdf')).toMatch(/^x.*\.pdf$/))
    for (const stamp of ['Authentication-Results: x\r\n', 'Authentication-Results: mx.google.com\r\n', 'Authentication-Results: mx.google.com; dkim=pass ', '\r\n\t'])
      quick(() => expect(passedChecks({ headers: Buffer.from(stamp.repeat(40_000)) } as never, 'gmail', 'a@studio.example')).toBe(false))
  })

  it('show the first of countless recipients, files and texts', () => {
    expect(toAddresses(Array.from({ length: 9000 }, (_, i) => ({ address: `p${i}@example.com` })))).toHaveLength(500)
    const leaf = (type: string, part: number) => ({ type, part: String(part), size: 10, encoding: '7bit' })
    const many = describeParts({ type: 'multipart/mixed', childNodes: Array.from({ length: 9000 }, (_, i) => leaf('application/pdf', i + 1)) } as never)
    expect(many.files).toHaveLength(500)
    const texts = describeParts({ type: 'multipart/mixed', childNodes: Array.from({ length: 900 }, (_, i) => ({ type: 'multipart/alternative', childNodes: [leaf('text/plain', i + 1)] })) } as never)
    expect(texts.segments).toHaveLength(8)
  })
})

describe('the blue tick on received mail', () => {
  const message = (stamp: string) => ({ headers: Buffer.from(stamp) }) as never
  it('needs the word of the service that received it', () => {
    const passed = 'Authentication-Results: mx.google.com;\r\n dkim=pass header.i=@studio.example; dmarc=pass (p=NONE) header.from=studio.example\r\n'
    expect(passedChecks(message(passed), 'gmail', 'a@studio.example')).toBe(true)
    // The same words, written by the sender under a name of their own.
    expect(passedChecks(message(passed.replace('mx.google.com', 'mx.evil.example')), 'gmail', 'a@studio.example')).toBe(false)
    expect(passedChecks(message('Authentication-Results: mx.google.com; dkim=fail; dmarc=fail\r\n' + passed), 'gmail', 'a@studio.example')).toBe(false)
    expect(passedChecks(message(passed), 'custom', 'a@studio.example')).toBe(false)
  })

  it('needs a signature of the same domain', () => {
    const signed = (domain: string) => message(`Authentication-Results: mx.google.com; dkim=pass header.i=@${domain} header.s=x; spf=pass\r\n`)
    expect(passedChecks(signed('studio.example'), 'gmail', 'a@mail.studio.example')).toBe(true)
    expect(passedChecks(signed('evil.example'), 'gmail', 'a@studio.example')).toBe(false)
    expect(passedChecks(signed('dio.example'), 'gmail', 'a@studio.example')).toBe(false)
  })
})
