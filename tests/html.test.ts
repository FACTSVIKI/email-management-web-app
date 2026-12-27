import { describe, expect, it, vi } from 'vitest'
import { bodyOf, elements, headOf, readPage, roughText, textOf, TooComplex, write } from '../server/lib/dom.ts'
import { textToHtml } from '../server/lib/escape.ts'
import { html as inHelper, inHelper as run } from '../server/lib/html-jobs.ts'
import { cleanMail, cleanTemplate, importPage, localPictures, prepareOutgoing, quote } from '../server/lib/html.ts'

const mail = (html: string, pictures: Record<string, string> = {}) => cleanMail(html, new Map(Object.entries(pictures)))

describe('received messages', () => {
  it.each([
    ['scripts', '<script>alert(1)</script><p>hi</p>'],
    ['event handlers', '<img src="x" onerror="alert(1)"><body onload="alert(1)">'],
    ['links that run code', '<a href="javascript:alert(1)">a</a><a href="java&#10;script:alert(1)">b</a><a href="&#1;JavaScript:alert(1)">c</a><a href="vbscript:alert(1)">d</a>'],
    ['pages inside links', '<a href="data:text/html,<script>alert(1)</script>">a</a>'],
    ['frames', '<iframe srcdoc="<script>alert(1)</script>"></iframe><iframe src="javascript:alert(1)"></iframe>'],
    ['plug-ins', '<object data="javascript:alert(1)"></object><embed src="javascript:alert(1)">'],
    ['text that only looks harmless without scripts', '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>'],
    ['hidden page parts', '<div><template shadowrootmode="open"><img src=x onerror=alert(1)></template></div>'],
    ['drawings', '<svg onload="alert(1)"><script>alert(1)</script><style><img src=x onerror=alert(1)></style></svg>'],
    ['formulas', '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;"></table></mtext></math>'],
    ['old styles', '<p style="width:expression(alert(1));background:url(javascript:alert(1))">x</p><style>@import url(x.css);p{behavior:url(alert(1))}</style>'],
    ['words that join up once something is taken out', '<style></sty@import x;le><script>alert(1)</script></style><style>@imp@import x;ort url(y);</style>'],
    ['a style sheet that ends early', '<style>p{background:url("cid:a")}</style>'],
  ])('lose %s', (_what, html) => {
    const clean = mail(html, { a: '/x</style><script>alert(1)</script>' }).html
    // Read once more, the way a browser would: nothing active may come out of it.
    expect(elements(readPage(clean)).map((el) => el.name)).not.toContain('script')
    expect(clean.replace(/<style>[^]*?<\/style>/g, (sheet) => sheet.replace(/<script/g, ''))).not.toMatch(/<(script|iframe|object|embed|noscript|template|svg|math)|\son\w+\s*=|(java|vb)script:|@import|expression\(/i)
  })

  it('cannot move the reader on, ask for passwords or change where links lead', () => {
    const clean = mail('<html><head><meta http-equiv="refresh" content="0;url=https://evil.example"><base href="https://evil.example/"></head><body><form action="https://evil.example"><input name="password"><button formaction="https://evil.example/b">Sign in</button></form><a href="https://shop.example" target="_top" ping="https://evil.example/p">Shop</a></body></html>').html
    expect(clean).not.toMatch(/<(meta|base|form|input|button)|ping|evil\.example/)
    expect(clean).toContain('<a href="https://shop.example" target="_blank" rel="noopener noreferrer nofollow">Shop</a>')
  })

  it('show the pictures that came with them', () => {
    const result = mail('<img src="cid:logo@x"><p style="background:url(\'cid:back%40x\')">x</p><img src="cid:gone">', { 'logo@x': '/api/1', 'back@x': '/api/2' })
    expect(result.html).toContain('src="/api/1"')
    expect(result.html).toContain('/api/2')
    expect(result.html).not.toContain('cid:')
    expect(result.usedCids).toEqual(['logo@x', 'back@x'])
    expect(mail('<img src="cid:constructor"><img src="cid:__proto__">').html).not.toContain('src')
  })

  it('say when something would be loaded from elsewhere', () => {
    for (const html of ['<img src="https://a.example/x.gif">', '<img src="//a.example/x.gif">', '<table><tr><td background="http://a.example/x.gif">x</td></tr></table>', '<p style="background:url(https://a.example/x.gif)">', '<img srcset="https://a.example/x.gif 2x">', '<style>p{background:url(//a.example/x)}</style>']) expect(mail(html).hasRemoteContent, html).toBe(true)
    for (const html of ['<a href="https://a.example">link</a>', '<p>https://a.example/x.gif</p>', '<img src="data:image/png;base64,AA">']) expect(mail(html).hasRemoteContent, html).toBe(false)
  })
})

describe('the policy of a message frame', () => {
  it.each([
    ['a plain fragment', '<p>x</p>'],
    ['a whole page', '<!doctype html><html lang="en"><head><title>x</title></head><body>x</body></html>'],
    ['a head hidden in a comment', '<!-- <head> --><html><head></head><body><img src="https://t.example/x.gif"></body></html>'],
    ['a comment behind the doctype', '<!doctype html><!-- <html><head> --><html><head></head><body>x</body></html>'],
    ['a head in a title', '<html title="<head>"><head><title><head></title></head><body>x</body></html>'],
  ])('comes first in %s', async (_what, html) => {
    vi.stubGlobal('navigator', { vendor: 'Apple Computer, Inc.' })
    vi.stubGlobal('location', { origin: 'https://mail.example' })
    const { policy, withHead } = await import('@/lib/frame')
    const page = readPage(withHead(html, policy('own')))
    const first = elements(headOf(page)!)[0]!
    expect(first.attribs['http-equiv']).toBe('Content-Security-Policy')
    expect(first.attribs.content).toBe("default-src 'none'; img-src data: blob: https://mail.example; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'")
    expect(textOf(bodyOf(page)) || write(bodyOf(page))).toMatch(/x/)
    vi.unstubAllGlobals()
  })
})

describe('templates', () => {
  it('keep their layout and notes for Outlook, and lose what is active', () => {
    const source = '<!DOCTYPE html><html><head><style>.a{color:red}</style><!--[if mso]><xml>o</xml><![endif]--></head><body onload="x()"><!--[if mso]><table><![endif]--><p class="a">Hi {{name}}</p><script>x()</script></body></html>'
    const clean = cleanTemplate(source)
    expect(clean).toContain('<!--[if mso]><table><![endif]-->')
    expect(clean).toContain('.a{color:red}')
    expect(clean).toContain('Hi {{name}}')
    expect(clean).not.toMatch(/script|onload/)
    expect(cleanTemplate('<p>only a part</p>')).toBe('<p>only a part</p>')
    // The document type decides how mail programs lay out tables with pictures.
    const type = '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">'
    expect(cleanTemplate(`${type}<html><body>x</body></html>`)).toContain(type)
  })

  it('lose the invisible pictures of whoever made them, and only those', () => {
    const picture = (more: string) => `<img src="https://t.example/open" ${more}>`
    const withoutTrackers = (html: string) => importPage(html, {}).html
    for (const more of ['width="1" height="1"', 'width="0" height="0"', 'style="width:1px;height:1px"', 'style="display:none"', 'style="visibility: hidden"', 'width="600" height="1" style="width:1px!important;height:1px!important"']) expect(withoutTrackers(picture(more)), more).not.toContain('<img')
    for (const more of ['', 'width="1"', 'width="600" height="1"', 'width="24" height="24"', 'style="max-width:1px"']) expect(withoutTrackers(picture(more)), more).toContain('<img')
    expect(withoutTrackers('<img src="data:image/gif;base64,AA" width="1" height="1">')).toContain('<img')
  })

  it('get full addresses when they come from a website', () => {
    const page = importPage('<a href="/a">a</a><img src="b.png"><a href="#top">t</a><a href="mailto:x@y.example">m</a><a href="{{link}}">l</a><a href="*|UNSUB|*">u</a><p style="background:url(c.png)">p</p>', { base: 'https://site.example/mail/index.html' }).html
    expect(page).toContain('href="https://site.example/a"')
    expect(page).toContain('src="https://site.example/mail/b.png"')
    for (const kept of ['href="#top"', 'href="mailto:x@y.example"', 'href="{{link}}"', 'href="{{unsubscribe_link}}"', 'https://site.example/mail/c.png']) expect(page).toContain(kept)
  })
})

describe('messages on their way out', () => {
  it('carry their pictures inside', () => {
    const source = '<p>Hi</p><img src="/api/uploads/a"><img src="/api/uploads/a"><img src="data:image/png;base64,AA"><img src="https://web.example/x.png"><img src="/api/uploads/gone">'
    expect(localPictures(source)).toEqual(['/api/uploads/a', 'data:image/png;base64,AA', '/api/uploads/gone'])
    const { html } = prepareOutgoing(source, new Map([['/api/uploads/a', 'one@x'], ['data:image/png;base64,AA', 'two@x']]))
    expect(html.match(/src="[^"]*"/g)).toEqual(['src="cid:one@x"', 'src="cid:one@x"', 'src="cid:two@x"', 'src="https://web.example/x.png"'])
    expect(html).toMatch(/^<!DOCTYPE html>/)
  })

  it('leave without anything active, and with their styles on the elements', () => {
    const { html } = prepareOutgoing('<html><head><meta charset="windows-1252"><style>p{color:#ff0000}@media print{p{color:#000}}</style></head><body><p data-np="1" contenteditable="true" onclick="x()">Hi</p><script>x()</script></body></html>', new Map())
    expect(html).toContain('<p style="color:#ff0000">Hi</p>')
    expect(html).toContain('@media print')
    expect(html.match(/charset="[^"]*"/g)).toEqual(['charset="utf-8"'])
    expect(html).not.toMatch(/script|onclick|data-np|contenteditable/)
    // A plain fragment keeps the rules that only work in a style sheet.
    expect(prepareOutgoing('<style>@media print{p{color:#000}}</style><p>x</p>', new Map()).html).toMatch(/<head>.*@media print.*<\/head>/)
  })

  it.each([
    ['the later of two equal rules', 'p{color:red} p{color:blue}', '', 'color:blue'],
    ['an ID before a class before a name', '#a{color:red} .b{color:blue} p{color:green;margin:0}', '', 'margin:0;color:red'],
    ['the element itself before any rule', '#a{color:red;margin:0}', 'color:blue', 'margin:0;color:blue'],
    ['what is important before all', 'p{color:red!important} #a{color:blue}', 'color:green', 'color:red!important;color:green'],
    ['the order of short and long forms', 'p{margin:0} .b{margin-top:4px}', '', 'margin:0;margin-top:4px'],
    ['two values for old and new programs', 'p{background:red;background:linear-gradient(red,blue)}', '', 'background:red;background:linear-gradient(red,blue)'],
    ['semicolons inside addresses', '.b{color:red}', 'background:url(data:image/gif;base64,AA)', 'color:red;background:url(data:image/gif;base64,AA)'],
    ['rules in comments, as Outlook writes them', '<!-- p{color:red} -->', '', 'color:red'],
    ['nothing for a state, a screen or a part', 'p:hover{color:red} @media print{p{color:red}} p::before{color:red} p:{color:red} p{font-size:9px', '', 'font-size:9px'],
  ])('follow the rules of style sheets: %s', (_what, css, own, expected) => {
    expect(quote(`<style>${css}</style><p id="a" class="b"${own && ` style="${own}"`}>x</p>`)).toBe(`<p id="a" class="b" style="${expected}">x</p>`)
  })

  it('give Outlook the sizes and colors of tables as attributes', () => {
    expect(quote('<style>td{width:120px;background-color:#eeeeee} table{width:100%} img{width:40.6px}</style><table><tr><td><img src="https://a.example/x.png"></td></tr></table>')).toMatch(/<table style="width:100%" width="100%">.*<td style="[^"]*" width="120" bgcolor="#eeeeee"><img src="[^"]*" style="[^"]*" width="41">/)
  })

  it('are quoted without the page around them', () => {
    expect(quote('<html><head><title>T</title><style>b{color:blue}</style></head><body style="background:#eee" bgcolor="#fff"><b>x</b></body></html>')).toBe('<div style="background:#eee;background-color:#fff"><b style="color:blue">x</b></div>')
  })
})

describe('the plain version of a message', () => {
  const text = (html: string) => prepareOutgoing(html, new Map()).text

  it('reads like the message looks', () => {
    expect(text('<h1>Offer</h1><p>See <a href="https://a.example/x">the page</a>, or <a href="https://b.example">https://b.example</a>.</p>')).toBe('Offer\n\nSee the page [https://a.example/x], or https://b.example.')
    expect(text('<div>One</div><div><br></div><div>Two&nbsp;<b>bold</b> <i>words</i>!</div><p>Three<br>lines<br></p><p>End</p>')).toBe('One\n\nTwo bold words!\n\nThree\nlines\n\nEnd')
    expect(text('<ul><li>Tea<ol start="3"><li>Green</li><li>Black</li></ol></li><li><p>Milk</p><p>Cold</p></li></ul>After')).toBe('- Tea\n  3. Green\n  4. Black\n- Milk\n\n  Cold\n\nAfter')
    expect(text('<table><tr><th>Lamp</th><td>12,50 €</td></tr><tr><td>Table</td><td><b>80</b> €</td></tr></table>')).toBe('Lamp  12,50 €\nTable  80 €')
    expect(text('Yes!<blockquote>Shall we?<blockquote>Older<br>words</blockquote></blockquote>')).toBe('Yes!\n\n> Shall we?\n\n> > Older\n> > words')
    expect(text('<pre>a  b\n\n  c</pre>')).toBe('a  b\n\n  c')
  })

  it('leaves out what is not to be seen, and says what pictures show', () => {
    expect(text('<div style="display: none">Preview</div><style>p{}</style><a href="https://shop.example"><img alt="Shop now" src="x"></a><img alt="" src="y"><a href="https://x.example/f"><img src="z"></a>')).toBe('Shop now [https://shop.example] [https://x.example/f]')
  })

  it('becomes HTML again', () => {
    expect(textToHtml('a < b\nhttps://a.example/x?y=1&z=2.')).toBe('a &lt; b<br><a href="https://a.example/x?y=1&amp;z=2">https://a.example/x?y=1&amp;z=2</a>.')
  })
})

describe('messages made to stop the app', () => {
  const many = 100_000
  it.each([
    ['nested deeply', '<div>'.repeat(many), true],
    ['nested in bold', '<b><p>'.repeat(many), true],
    ['nested in tables', '<table><tr><td>'.repeat(many), true],
    ['with countless elements', '<i>a</i>'.repeat(3 * many), true],
    ['with countless pictures', '<img>'.repeat(3 * many), true],
    ['with countless attributes', `<p ${Array.from({ length: many }, (_, i) => `a${i}=1`).join(' ')}>x</p>`, false],
    ['with half letters', `<p>${'\udc00\ud83d'.repeat(many)}</p>`, false],
    ['with open comments', '<!--'.repeat(many), false],
    ['with open brackets', '<'.repeat(5 * many), false],
    ['with open addresses', `<p style="${'url('.repeat(many)}">x</p><style>${'url(cid:'.repeat(many)}</style>`, false],
    ['with open quotes', `<p style="${`url('`.repeat(many)}">x</p>`, false],
    ['with long spaces', `<style>url(${' '.repeat(many)}</style><p style="color:red${' '.repeat(many)}x!${' '.repeat(many)}y">x</p><img src="${' '.repeat(many)}x">`, false],
    ['with many scripts', '<script></script>'.repeat(many), false],
  ])('are dealt with quickly: %s', (_what, html, refused) => {
    const from = performance.now()
    for (const work of [() => cleanMail(html, new Map()), () => cleanTemplate(html), () => prepareOutgoing(html, new Map()), () => importPage(html, {}), () => quote(html), () => roughText(html)]) {
      if (refused && !String(work).includes('roughText')) expect(work).toThrow(TooComplex)
      else work()
    }
    expect(performance.now() - from).toBeLessThan(6000)
  })

  it('end with the helper, not with the app', async () => {
    await expect(run('cleanMail', ['<p>x</p>'.repeat(50_000), new Map()], 1)).rejects.toMatchObject({ code: 'too_complex', status: 422 })
    await expect(inHelper.cleanTemplate('<div>'.repeat(5000))).rejects.toMatchObject({ code: 'too_complex' })
    expect(await inHelper.cleanTemplate('<p onclick="x()">still here</p>')).toBe('<p>still here</p>')
    const pictures = new Map([['a', '/api/1']])
    const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => inHelper.cleanMail(`<img src="cid:a"><p>${i}</p>`, pictures)))
    expect(answers.map((a) => a.html.match(/<p>(\d+)/)![1])).toEqual(Array.from({ length: 12 }, (_, i) => String(i)))
    expect(answers[0]!.usedCids).toEqual(['a'])
  })

  it('still show their words', () => {
    expect(roughText('<div><p>Hello</p> there<b> you</b><i')).toBe('Hello\nthere\nyou')
  })
})
