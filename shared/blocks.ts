/**
 * The basic template builder. A design is a list of blocks; this file turns it into HTML that mail
 * programs agree on: tables, inline styles, and one small style sheet for phones. The builder in the
 * browser and the ready-made templates on the server both use it, so they always look the same.
 */

export type Align = 'left' | 'center' | 'right'
export type FontKey = 'sans' | 'system' | 'humanist' | 'serif' | 'book' | 'mono'

export const FONTS: Record<FontKey, { label: string; stack: string }> = {
  sans: { label: 'Arial', stack: 'Arial, Helvetica, sans-serif' },
  system: { label: 'System', stack: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" },
  humanist: { label: 'Trebuchet', stack: "'Trebuchet MS', 'Segoe UI', Tahoma, sans-serif" },
  serif: { label: 'Georgia', stack: "Georgia, 'Times New Roman', serif" },
  book: { label: 'Palatino', stack: "'Palatino Linotype', 'Book Antiqua', Palatino, Georgia, serif" },
  mono: { label: 'Courier', stack: "'Courier New', Courier, monospace" },
}

interface Base {
  id: string
  /** Empty means: show the page's own background. */
  background: string
  /** Empty means: use the page's own text color. */
  color: string
  padTop: number
  padBottom: number
  padSide: number
}

export interface HeadingBlock extends Base { type: 'heading'; html: string; size: number; weight: 400 | 600 | 700 | 800; align: Align; font: FontKey | ''; tight: boolean }
export interface TextBlock extends Base { type: 'text'; html: string; size: number; align: Align }
export interface ButtonBlock extends Base { type: 'button'; label: string; url: string; align: Align; fill: string; ink: string; radius: number; style: 'solid' | 'outline'; full: boolean }
export interface ImageBlock extends Base { type: 'image'; src: string; alt: string; url: string; width: number; align: Align; radius: number }
export interface Column { src: string; alt: string; heading: string; html: string; label: string; url: string }
export interface ColumnsBlock extends Base { type: 'columns'; columns: Column[]; align: Align; gap: number; radius: number; cell: string }
export interface Row { title: string; detail: string; value: string; strong: boolean }
export interface ListBlock extends Base { type: 'list'; rows: Row[]; lines: boolean; size: number }
export interface DividerBlock extends Base { type: 'divider'; thickness: number; line: string; style: 'solid' | 'dashed' | 'dotted' }
export interface SpacerBlock extends Base { type: 'spacer'; height: number }
export interface SocialLink { network: string; url: string }
export interface SocialBlock extends Base { type: 'social'; links: SocialLink[]; align: Align; size: number }
export interface HtmlBlock extends Base { type: 'html'; html: string }
export type Block = HeadingBlock | TextBlock | ButtonBlock | ImageBlock | ColumnsBlock | ListBlock | DividerBlock | SpacerBlock | SocialBlock | HtmlBlock
export type BlockType = Block['type']

export interface Design {
  version: 1
  preheader: string
  page: string
  body: string
  text: string
  link: string
  font: FontKey
  width: number
  radius: number
  /** Space above and below the message itself. */
  margin: number
  blocks: Block[]
}

let counter = 0
export const blockId = () => `b${Date.now().toString(36)}${(counter++).toString(36)}`

const base = (): Base => ({ id: blockId(), background: '', color: '', padTop: 12, padBottom: 12, padSide: 40 })
const defaults: { [T in BlockType]: () => Extract<Block, { type: T }> } = {
  heading: () => ({ ...base(), type: 'heading', html: 'Your heading', size: 30, weight: 700, align: 'left', font: '', tight: true }),
  text: () => ({ ...base(), type: 'text', html: 'Write something here.', size: 16, align: 'left' }),
  button: () => ({ ...base(), type: 'button', label: 'Button', url: 'https://', align: 'left', fill: '#111111', ink: '#ffffff', radius: 8, style: 'solid', full: false }),
  image: () => ({ ...base(), type: 'image', src: '', alt: '', url: '', width: 100, align: 'center', radius: 0 }),
  columns: () => ({ ...base(), type: 'columns', columns: [{ ...column(), heading: 'First' }, { ...column(), heading: 'Second' }], align: 'left', gap: 24, radius: 0, cell: '' }),
  list: () => ({ ...base(), type: 'list', rows: [{ title: 'Item', detail: 'Short description', value: '20.00', strong: false }, { title: 'Total', detail: '', value: '20.00', strong: true }], lines: true, size: 15 }),
  divider: () => ({ ...base(), type: 'divider', thickness: 1, line: '#d9d9d6', style: 'solid' }),
  spacer: () => ({ ...base(), type: 'spacer', height: 32, padTop: 0, padBottom: 0 }),
  social: () => ({ ...base(), type: 'social', links: [{ network: 'Instagram', url: 'https://instagram.com/' }, { network: 'LinkedIn', url: 'https://linkedin.com/' }], align: 'left', size: 14 }),
  html: () => ({ ...base(), type: 'html', html: '<p>Your own HTML</p>', padTop: 0, padBottom: 0, padSide: 0 }),
}
export const column = (): Column => ({ src: '', alt: '', heading: '', html: 'A few words about it.', label: '', url: '' })

export function newBlock<T extends BlockType>(type: T, values: Partial<Extract<Block, { type: T }>> = {}): Extract<Block, { type: T }> {
  return { ...defaults[type](), ...values } as Extract<Block, { type: T }>
}

export const newDesign = (values: Partial<Design> = {}): Design => ({ version: 1, preheader: '', page: '#eeeeec', body: '#ffffff', text: '#1d1d1f', link: '#1a5fd0', font: 'sans', width: 600, radius: 12, margin: 32, blocks: [], ...values })

/** As much as one template may hold. The builder stops here too. */
export const MOST = { blocks: 300, columns: 4, rows: 40, links: 10 } as const

const CHOICES: Record<string, readonly unknown[]> = {
  align: ['left', 'center', 'right'],
  weight: [400, 600, 700, 800],
  font: Object.keys(FONTS),
  'heading.font': ['', ...Object.keys(FONTS)],
  'button.style': ['solid', 'outline'],
  'divider.style': ['solid', 'dashed', 'dotted'],
}
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object'

/** Takes over every value of the kind that `usual` has in its place, and keeps the usual one for the rest. */
function fill<T extends object>(usual: T, saved: unknown, type = ''): T {
  const read = ([key, otherwise]: [string, unknown]) => {
    const value = isObject(saved) && Object.hasOwn(saved, key) ? saved[key] : undefined
    const choices = CHOICES[`${type}.${key}`] ?? CHOICES[key]
    const fits = typeof value === typeof otherwise && !isObject(otherwise) && (typeof value !== 'number' || Number.isFinite(value)) && (!choices || choices.includes(value))
    return [key, fits ? value : otherwise]
  }
  return Object.fromEntries(Object.entries(usual).map(read)) as T
}

const list = <T extends object>(saved: unknown, blank: T, most: number): T[] | null => (Array.isArray(saved) ? saved.slice(0, most).map((item) => fill(blank, item)) : null)

function readBlock(saved: unknown): Block | null {
  if (!isObject(saved) || typeof saved.type !== 'string' || !Object.hasOwn(defaults, saved.type)) return null
  const block = fill<Block>(defaults[saved.type as BlockType](), saved, saved.type)
  if (block.type === 'columns') block.columns = list(saved.columns, { ...column(), html: '' }, MOST.columns) ?? block.columns
  if (block.type === 'list') block.rows = list(saved.rows, { title: '', detail: '', value: '', strong: false }, MOST.rows) ?? block.rows
  if (block.type === 'social') block.links = list(saved.links, { network: '', url: '' }, MOST.links) ?? block.links
  return block
}

/** Accepts what was saved earlier, filling in anything a newer version has added and leaving out what no version knows. */
export function readDesign(value: unknown): Design | null {
  if (!isObject(value) || !Array.isArray(value.blocks)) return null
  const known = new Set<string>()
  const blocks = value.blocks.slice(0, MOST.blocks).map(readBlock).filter((b) => b !== null)
  for (const block of blocks) {
    if (!/^[\w-]{1,40}$/.test(block.id) || known.has(block.id)) block.id = blockId()
    known.add(block.id)
  }
  return { ...fill(newDesign(), value), version: 1, blocks }
}

/* ---------- HTML ---------- */

const esc = (value: string) => value.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const safeColor = (value: string, fallback: string) => (/^#[0-9a-f]{3,8}$/i.test(value) ? value : fallback)
const num = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(value) || 0)))
const link = (value: string) => (/^(https?:\/\/|mailto:|tel:|#|\{\{)/i.test(value.trim()) ? value.trim() : value.trim() ? `https://${value.trim()}` : '#')
const picture = (value: string) => (/^(https?:\/\/|data:image\/|\/api\/|\{\{)/i.test(value.trim()) ? value.trim() : '')

interface Context { design: Design; editing: boolean }

const table = (attributes: string, inside: string) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0" ${attributes}>${inside}</table>`

function button(ctx: Context, b: { label: string; url: string; fill: string; ink: string; radius: number; style: 'solid' | 'outline'; full: boolean; align: Align }, size = 16): string {
  const fill = safeColor(b.fill, '#111111')
  const ink = safeColor(b.ink, '#ffffff')
  const outline = b.style === 'outline'
  const radius = num(b.radius, 0, 60)
  const font = FONTS[ctx.design.font].stack
  const cell = outline ? `border:2px solid ${fill};border-radius:${radius}px` : `background:${fill};border-radius:${radius}px`
  const edit = ctx.editing ? ' data-edit="label"' : ''
  return table(
    `align="${b.align}"${b.full ? ' width="100%"' : ''} style="${b.full ? 'width:100%;' : ''}border-collapse:separate"`,
    `<tr><td align="center" ${outline ? '' : `bgcolor="${fill}" `}style="${cell}"><a href="${esc(link(b.url))}" target="_blank"${edit} style="display:${b.full ? 'block' : 'inline-block'};padding:${size - 3}px ${size + 8}px;font-family:${esc(font)};font-size:${size}px;line-height:1.25;font-weight:700;color:${outline ? fill : ink};text-decoration:none;border-radius:${radius}px">${esc(b.label)}</a></td></tr>`,
  )
}

function image(ctx: Context, b: Pick<ImageBlock, 'src' | 'alt' | 'url' | 'radius'>, width: number): string {
  const src = picture(b.src)
  if (!src) return ctx.editing ? `<div data-empty="image" style="border:2px dashed #b9b9b5;border-radius:8px;padding:44px 16px;text-align:center;font-family:Arial,sans-serif;font-size:14px;color:#77776f">Choose a picture</div>` : ''
  const img = `<img src="${esc(src)}" alt="${esc(b.alt)}" width="${width}" style="display:block;width:100%;max-width:${width}px;height:auto;border:0;border-radius:${num(b.radius, 0, 60)}px">`
  return b.url && !ctx.editing ? `<a href="${esc(link(b.url))}" target="_blank" style="display:block;text-decoration:none">${img}</a>` : img
}

function content(ctx: Context, b: Block, inner: number): string {
  const { design } = ctx
  const color = safeColor(b.color, safeColor(design.text, '#1d1d1f'))
  const font = FONTS[design.font].stack
  const edit = (field: string) => (ctx.editing ? ` data-edit="${field}"` : '')
  switch (b.type) {
    case 'heading': {
      const size = num(b.size, 12, 120)
      const face = FONTS[b.font || design.font].stack
      return `<h1 class="np-h${size > 40 ? ' np-big' : ''}"${edit('html')} style="margin:0;font-family:${esc(face)};font-size:${size}px;line-height:${size > 40 ? 1.05 : 1.2};font-weight:${b.weight};letter-spacing:${b.tight && size > 20 ? '-0.02em' : 'normal'};color:${color};text-align:${b.align}">${b.html}</h1>`
    }
    case 'text':
      return `<div${edit('html')} style="font-family:${esc(font)};font-size:${num(b.size, 10, 40)}px;line-height:1.6;color:${color};text-align:${b.align}">${b.html}</div>`
    case 'button':
      return button(ctx, b)
    case 'image': {
      const width = Math.round((inner * num(b.width, 10, 100)) / 100)
      return table(`align="${b.align}" width="${width}" style="width:${b.width}%;max-width:${width}px"`, `<tr><td>${image(ctx, b, width)}</td></tr>`)
    }
    case 'columns': {
      const count = b.columns.length || 1
      const gap = num(b.gap, 0, 60)
      const width = Math.floor((inner - gap * (count - 1)) / count)
      const cell = safeColor(b.cell, '')
      const pad = cell ? 20 : 0
      const cells = b.columns.map((c, i) => {
        const parts = [
          c.src || (ctx.editing && b.columns.some((x) => x.src)) ? `<div data-col="${i}" style="padding-bottom:14px">${image(ctx, { src: c.src, alt: c.alt, url: c.url, radius: b.radius }, width - pad * 2)}</div>` : '',
          c.heading ? `<div${ctx.editing ? ` data-edit="columns.${i}.heading"` : ''} style="font-family:${esc(font)};font-size:18px;line-height:1.3;font-weight:700;color:${color};text-align:${b.align};padding-bottom:6px">${c.heading}</div>` : '',
          c.html ? `<div${ctx.editing ? ` data-edit="columns.${i}.html"` : ''} style="font-family:${esc(font)};font-size:15px;line-height:1.55;color:${color};text-align:${b.align}">${c.html}</div>` : '',
          c.label ? `<div style="padding-top:10px;text-align:${b.align}"><a href="${esc(link(c.url))}" target="_blank" style="font-family:${esc(font)};font-size:15px;font-weight:700;color:${safeColor(design.link, '#1a5fd0')};text-decoration:underline">${esc(c.label)}</a></div>` : '',
        ].join('')
        const space = i ? `<td class="np-gap" width="${gap}" style="width:${gap}px;font-size:0;line-height:0">&nbsp;</td>` : ''
        return `${space}<td class="np-col" width="${width}" valign="top" ${cell ? `bgcolor="${cell}" ` : ''}style="width:${width}px;vertical-align:top;${cell ? `background:${cell};` : ''}${pad ? `padding:${pad}px;` : ''}${b.radius && cell ? `border-radius:${num(b.radius, 0, 60)}px` : ''}">${parts || '&nbsp;'}</td>`
      })
      return table('width="100%" style="width:100%;border-collapse:separate"', `<tr>${cells.join('')}</tr>`)
    }
    case 'list': {
      const size = num(b.size, 11, 24)
      const line = solidLine(design, b, color)
      const rows = b.rows.map((r, i) => {
        const border = b.lines && i ? `border-top:1px solid ${line};` : ''
        const weight = r.strong ? 700 : 400
        const cellEdit = (field: string) => (ctx.editing ? ` data-edit="rows.${i}.${field}"` : '')
        return `<tr><td valign="top" style="${border}padding:12px 16px 12px 0;font-family:${esc(font)};font-size:${size}px;line-height:1.45;color:${color}"><span${cellEdit('title')} style="font-weight:${r.strong ? 700 : 600}">${r.title}</span>${r.detail ? `<br><span${cellEdit('detail')} style="font-size:${size - 1}px;opacity:.75">${r.detail}</span>` : ''}</td><td valign="top" align="right" style="${border}padding:12px 0;font-family:${esc(font)};font-size:${size}px;line-height:1.45;font-weight:${weight};color:${color};text-align:right;white-space:nowrap"><span${cellEdit('value')}>${r.value}</span></td></tr>`
      })
      return table('width="100%" style="width:100%;border-collapse:collapse"', rows.join(''))
    }
    case 'divider':
      return `<div style="border-top:${num(b.thickness, 1, 20)}px ${b.style} ${safeColor(b.line, '#d9d9d6')};font-size:0;line-height:0">&nbsp;</div>`
    case 'spacer':
      return `<div style="height:${num(b.height, 4, 300)}px;line-height:${num(b.height, 4, 300)}px;font-size:0">&nbsp;</div>`
    case 'social':
      return `<div style="font-family:${esc(font)};font-size:${num(b.size, 10, 24)}px;line-height:2;text-align:${b.align}">${b.links.map((l) => `<a href="${esc(link(l.url))}" target="_blank" style="color:${color};font-weight:700;text-decoration:none;white-space:nowrap">${esc(l.network)}</a>`).join('<span style="display:inline-block;width:20px">&nbsp;</span> ')}</div>`
    case 'html':
      return b.html
  }
}

/** Rule color for lists: the text color, mixed into whatever lies behind it, because mail programs dislike transparency. */
function solidLine(design: Design, b: Block, color: string): string {
  const back = safeColor(b.background, safeColor(design.body, '#ffffff'))
  const rgb = (hex: string) => {
    const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, (c) => c + c) : hex
    return [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16))
  }
  const [a, c] = [rgb(back), rgb(color)]
  return '#' + a.map((v, i) => Math.round(v * 0.82 + c[i]! * 0.18).toString(16).padStart(2, '0')).join('')
}

export function renderDesign(design: Design, options: { editing?: boolean; title?: string } = {}): string {
  const ctx: Context = { design, editing: Boolean(options.editing) }
  const width = num(design.width, 320, 900)
  const page = safeColor(design.page, '#eeeeec')
  const body = safeColor(design.body, '#ffffff')
  const rows = design.blocks.map((b) => {
    const side = num(b.padSide, 0, 120)
    const background = safeColor(b.background, '')
    const inside = content(ctx, b, width - side * 2)
    if (!inside && !ctx.editing) return ''
    return `<tr${ctx.editing ? ` data-block="${esc(b.id)}"` : ''}><td class="${side > 24 ? 'np-pad' : ''}" ${background ? `bgcolor="${background}" ` : ''}style="padding:${num(b.padTop, 0, 160)}px ${side}px ${num(b.padBottom, 0, 160)}px;${background ? `background:${background}` : ''}">${inside}</td></tr>`
  })
  const radius = num(design.radius, 0, 60)
  const margin = num(design.margin, 0, 120)
  const main = table(`width="${width}" bgcolor="${body}" class="np-main" style="width:100%;max-width:${width}px;background:${body};border-radius:${radius}px;border-collapse:separate;overflow:hidden"`, rows.join('\n'))
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(options.title ?? '')}</title>
<style>
body{margin:0;padding:0;-webkit-text-size-adjust:100%;text-size-adjust:100%}
p{margin:0 0 1em}p:last-child{margin-bottom:0}
a{color:${safeColor(design.link, '#1a5fd0')}}
img{max-width:100%}
@media (max-width:600px){
.np-pad{padding-left:22px!important;padding-right:22px!important}
.np-col{display:block!important;width:100%!important;box-sizing:border-box!important}
.np-gap{display:block!important;width:100%!important;height:22px!important}
.np-big{font-size:38px!important}
}
</style>
</head>
<body style="margin:0;padding:0;background:${page}">
${design.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${page}">${esc(design.preheader)}</div>\n` : ''}${table(
    `width="100%" bgcolor="${page}" style="width:100%;background:${page}"`,
    `<tr><td align="center" style="padding:${margin}px ${margin ? 12 : 0}px"><!--[if mso]><table role="presentation" width="${width}" cellpadding="0" cellspacing="0"><tr><td><![endif]-->${main}<!--[if mso]></td></tr></table><![endif]--></td></tr>`,
  )}
</body>
</html>`
}
