import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { MOST, newBlock, newDesign, readDesign, renderDesign, type BlockType } from '../shared/blocks.ts'
import { fillPlaceholders, findPlaceholders, normalizePlaceholders } from '../shared/placeholders.ts'
import { importFile, importHtml, importZip } from '../server/templates/import.ts'
import { library } from '../server/templates/library.ts'

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

describe('the builder', () => {
  it('turns every kind of block into a page of tables', () => {
    const types: BlockType[] = ['heading', 'text', 'button', 'image', 'columns', 'list', 'divider', 'spacer', 'social', 'html']
    const html = renderDesign(newDesign({ blocks: types.map((type) => newBlock(type)) }), { title: 'A & B' })
    expect(html).toContain('<title>A &amp; B</title>')
    expect(html).not.toContain('data-block')
    expect((html.match(/<table/g) ?? []).length).toBe((html.match(/<\/table>/g) ?? []).length)
    expect(renderDesign(newDesign({ blocks: types.map((type) => newBlock(type)) }), { editing: true }).match(/data-block/g)).toHaveLength(types.length)
  })

  it('does not let values break out of the page', () => {
    const html = renderDesign(newDesign({ page: 'red"><script>', preheader: '</div><script>', blocks: [newBlock('button', { label: '<script>x</script>', url: 'javascript:alert(1)', fill: '#fff"><script>' }), newBlock('image', { src: 'javascript:alert(1)', alt: '"><script>' }), newBlock('image', { src: 'https://a.example/x.png', alt: '"><script>' })] }))
    expect(html).not.toMatch(/<script|href="javascript:/)
  })

  it('reads what was saved, and nothing else', () => {
    const design = newDesign({ blocks: [newBlock('text', { html: 'Hi' })] })
    expect(readDesign(JSON.parse(JSON.stringify(design)))).toEqual(design)
    expect(readDesign({ blocks: [{ type: 'text', html: 'Old' }, { type: 'unknown' }, null] })!.blocks).toMatchObject([{ type: 'text', html: 'Old', size: 16 }])
    for (const other of [null, 'x', {}, { blocks: 'x' }]) expect(readDesign(other)).toBeNull()
  })

  it('takes nothing over that would break the page', () => {
    const odd = JSON.parse('{"font":"constructor","width":"wide","page":7,"extra":1,"blocks":[{"type":"constructor"},{"type":"heading","id":"a","html":5,"weight":"bold","align":"left;x:y","font":""},{"type":"button","id":"a","style":"dashed","radius":null},{"type":"divider","id":"<b>","style":"dashed"},{"type":"columns","columns":[null,{"heading":"One","src":{}},1,2,3,4,5]},{"type":"list","rows":{}},{"type":"social","links":[{"network":"X"}]}]}')
    const design = readDesign(odd)!
    expect(design).toMatchObject({ font: 'sans', width: 600, page: '#eeeeec' })
    expect(design).not.toHaveProperty('extra')
    expect(design.blocks.map((b) => b.type)).toEqual(['heading', 'button', 'divider', 'columns', 'list', 'social'])
    expect(design.blocks[0]).toMatchObject({ html: 'Your heading', weight: 700, align: 'left', font: '' })
    expect(design.blocks[1]).toMatchObject({ style: 'solid', radius: 8 })
    expect(design.blocks[2]).toMatchObject({ style: 'dashed' })
    expect((design.blocks[3] as { columns: unknown[] }).columns).toHaveLength(MOST.columns)
    expect((design.blocks[3] as { columns: unknown[] }).columns[1]).toEqual({ src: '', alt: '', heading: 'One', html: '', label: '', url: '' })
    expect(new Set(design.blocks.map((b) => b.id)).size).toBe(6)
    expect(renderDesign(design)).not.toMatch(/undefined|NaN|\[object/)
    expect(readDesign({ blocks: Array(100_000).fill({ type: 'columns', columns: Array(50).fill({}) }) })!.blocks).toHaveLength(MOST.blocks)
  })
})

describe('the ready-made templates', () => {
  it('are complete and leave no blank without a name', () => {
    const all = library()
    expect(all.length).toBeGreaterThanOrEqual(12)
    expect(new Set(all.map((t) => t.name)).size).toBe(all.length)
    for (const { name, subject, category, design } of all) {
      const html = renderDesign(design, { title: name })
      expect(subject && category, name).toBeTruthy()
      expect(html.length, name).toBeGreaterThan(1500)
      expect(html.replace(/\{\{\s*[\p{L}\p{N}_ .-]+\s*\}\}/gu, ''), name).not.toMatch(/\{\{|\}\}|undefined|NaN/)
    }
  })
})

describe('blanks', () => {
  it('are found once each and filled in safely', () => {
    expect(findPlaceholders('Hi {{first_name}}, {{ First Name }}', '{{company}}')).toEqual([{ key: 'first_name', label: 'First name' }, { key: 'company', label: 'Company' }])
    expect(fillPlaceholders('<p>{{name}}, {{missing}}</p>', { name: '<b>Eve</b>\nLane' }, { html: true })).toBe('<p>&lt;b&gt;Eve&lt;/b&gt;<br>Lane, {{missing}}</p>')
    expect(fillPlaceholders('{{name}}', { name: 'A & B' }, { html: false })).toBe('A & B')
  })

  it.each([
    ['*|FNAME|* *|LNAME|*', '{{first_name}} {{last_name}}'],
    ['*|IF:FNAME|*Hi*|END:IF|*', 'Hi'],
    ['*|LIST:COMPANY|*, *|CURRENT_YEAR|*', '{{company}}, {{year}}'],
    ['{{ contact.FIRSTNAME }}', '{{first_name}}'],
    ['{{params.orderNumber | default : "x"}}', '{{order_number}}'],
    ['%%firstName%%', '{{first_name}}'],
    ['[firstname,fallback=there]', '{{first_name}}'],
    ['{{name}}', '{{name}}'],
  ])('of other services are understood: %s', (theirs, ours) => {
    expect(normalizePlaceholders(theirs)).toBe(ours)
  })
})

describe('importing', () => {
  it('reads old character sets and takes the name from the page', async () => {
    const page = Buffer.from('<html><head><meta charset="windows-1252"><title>Gr\xfc\xdfe</title></head><body><p>Sch\xf6n</p><script>x()</script></body></html>', 'latin1')
    const { html, name } = await importHtml(page, 'mail.html')
    expect(name).toBe('Grüße')
    expect(html).toContain('Schön')
    expect(html).not.toContain('<script')
  })

  it('brings the pictures and styles of a zip file along', async () => {
    const zip = zipSync({
      '__MACOSX/index.html': strToU8('junk'),
      'mail/index.html': strToU8('<html><head><link rel="stylesheet" href="css/a.css"></head><body><img src="images/My%20logo.png"><img src="../../../../etc/passwd"><img src="https://web.example/x.png"><p>*|FNAME|*</p></body></html>'),
      'mail/css/a.css': strToU8('p{color:#ff0000}'),
      'mail/images/My logo.png': PIXEL,
      'mail/run.js': strToU8('x()'),
    })
    const { html, name } = await importZip(Buffer.from(zip), 'Spring.zip')
    expect(name).toBe('Spring')
    expect(html).toMatch(/src="data:image\/png;base64,/)
    expect(html).toContain('p{color:#ff0000}')
    expect(html).toContain('https://web.example/x.png')
    expect(html).toContain('{{first_name}}')
  })

  it('says what is wrong with other files', async () => {
    await expect(importFile(Buffer.from('x'), 'a.docx')).rejects.toThrow(/\.html file/)
    await expect(importFile(Buffer.from('just text'), 'a.html')).rejects.toThrow(/no HTML/)
    await expect(importFile(Buffer.from('PK\x03\x04broken'), 'a.zip')).rejects.toThrow(/could not be opened|no HTML page/)
    await expect(importZip(Buffer.from(zipSync({ 'a.png': PIXEL })), 'a.zip')).rejects.toThrow(/no HTML page/)
  })

  it('does not unpack more than it should', async () => {
    const huge = zipSync({ 'index.html': new Uint8Array(41 * 1024 * 1024) }, { level: 9 })
    expect(huge.length).toBeLessThan(200_000)
    await expect(importZip(Buffer.from(huge), 'a.zip')).rejects.toThrow(/more than 40 MB/)
  })
})
