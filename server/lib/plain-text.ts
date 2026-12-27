import { isTag, isText, type Document, type Element, type ParentNode } from 'domhandler'
import { bodyOf } from './dom.ts'

const SKIPPED = new Set(['head', 'style', 'script', 'title', 'noscript', 'template', 'object', 'svg', 'math', 'select', 'textarea'])
/** How many line breaks stand around an element: 2 leave an empty line. */
const AROUND: Record<string, number> = {
  p: 2, h1: 2, h2: 2, h3: 2, h4: 2, h5: 2, h6: 2, ul: 2, ol: 2, dl: 2, blockquote: 2, pre: 2,
  address: 1, article: 1, aside: 1, center: 1, dd: 1, div: 1, dt: 1, fieldset: 1, figcaption: 1, figure: 1, footer: 1, form: 1, header: 1, hr: 1, li: 1, main: 1, nav: 1, section: 1, table: 1, tr: 1, caption: 1,
}

/** Collects words and keeps account of the spaces and line breaks owed before the next one. */
class Lines {
  private readonly out: string[] = []
  private breaks = 0
  private space = ''
  /** What every new line starts with: quote marks and the indent of lists. */
  lead = ''
  /** A bullet or number that takes the place of the last indent, once. */
  marker = ''
  /** The words of the link that is being read. */
  label: string | null = null

  break(count: number): void {
    // Whatever opens right behind a bullet stands next to it.
    if (this.marker) return
    this.breaks = Math.max(this.breaks, count)
    this.space = ''
  }
  lineBreak(): void {
    if (this.out.length) this.breaks = Math.min(3, this.breaks + 1)
    this.space = ''
  }
  gap(text: string): void {
    if (!this.breaks && this.out.length) this.space = text
  }
  private open(): void {
    const start = this.out.length === 0
    if (start || this.breaks) {
      if (!start) this.out.push('\n'.repeat(this.breaks))
      this.out.push(this.marker ? this.lead.slice(0, this.lead.length - this.marker.length) + this.marker : this.lead)
      this.marker = ''
    } else this.out.push(this.space)
    this.breaks = 0
    this.space = ''
  }
  words(text: string): void {
    // Invisible characters only pad out previews.
    const flat = text.replace(/[\u00ad\u034f\u200b-\u200f\u2060\ufeff]/g, '').replace(/[\s\u00a0]+/g, ' ')
    const words = flat.trim()
    if (flat.startsWith(' ') && !this.space) this.gap(' ')
    if (!words) return
    this.open()
    this.out.push(words)
    if (this.label !== null) this.label += words
    if (flat.endsWith(' ')) this.gap(' ')
  }
  /** Text whose own spaces and lines matter. */
  exact(text: string): void {
    for (const [i, line] of text.replace(/^\n/, '').trimEnd().split('\n').entries()) {
      if (i) this.lineBreak()
      if (!line.trim()) continue
      this.open()
      this.out.push(line)
    }
  }
  toString(): string {
    return this.out.join('').trim()
  }
}

const bare = (address: string) => address.replace(/^(https?:\/\/|mailto:|tel:)/i, '').replace(/\/$/, '').toLowerCase()

/** The plain version that goes along with a message, for programs and people that prefer no HTML. */
export function toText(page: Document): string {
  const lines = new Lines()

  const list = (el: Element) => {
    let number = Number.parseInt(el.attribs.start ?? '1', 10) || 1
    for (const child of el.children) {
      if (!isTag(child)) continue
      const marker = child.name !== 'li' ? '' : el.name === 'ol' ? `${number++}. ` : '- '
      const before = lines.lead
      lines.break(1)
      lines.lead += ' '.repeat(marker.length)
      lines.marker = marker
      visit(child)
      lines.lead = before
      lines.marker = ''
      lines.break(1)
    }
  }

  const element = (el: Element): void => {
    if (SKIPPED.has(el.name) || 'hidden' in el.attribs || /display\s*:\s*none/i.test(el.attribs.style ?? '')) return
    if (el.name === 'br') return lines.lineBreak()
    if (el.name === 'img') return lines.words(el.attribs.alt ?? '')
    if (el.name === 'td' || el.name === 'th') lines.gap('  ')
    const inList = (el.name === 'ul' || el.name === 'ol') && (el.parent as Element | null)?.name === 'li'
    const around = inList ? 1 : (AROUND[el.name] ?? 0)
    if (around) lines.break(around)
    if (el.name === 'hr') lines.words('----------')
    else if (el.name === 'ul' || el.name === 'ol') list(el)
    else if (el.name === 'blockquote') {
      const before = lines.lead
      lines.lead += '> '
      visit(el)
      lines.lead = before
    } else if (el.name === 'a' && lines.label === null && /^\s*(https?:|mailto:|tel:)/i.test(el.attribs.href ?? '')) {
      const address = el.attribs.href!.trim()
      lines.label = ''
      visit(el)
      const label = lines.label
      lines.label = null
      if (bare(label.trim()) !== bare(address)) lines.words(` [${address}]`)
    } else visit(el)
    if (around) lines.break(around)
  }

  const visit = (parent: ParentNode): void => {
    const exact = isTag(parent) && parent.name === 'pre'
    for (const node of parent.children) {
      if (isText(node)) exact ? lines.exact(node.data) : lines.words(node.data)
      else if (isTag(node)) element(node)
    }
  }
  visit(bodyOf(page))
  return lines.toString()
}
