import { compile } from 'css-select'
import { parse as readSelector, type Selector } from 'css-what'
import type { AnyNode, Document, Element } from 'domhandler'
import { elements, textOf } from './dom.ts'

/** Hands every url(…) to `change`, which returns the address to use instead, or null for none. */
export function mapCssUrls(css: string, change: (url: string) => string | null): string {
  let out = ''
  let done = 0
  const start = /url\(\s*/gi
  for (let found = start.exec(css); found; found = start.exec(css)) {
    const quote = /["']/.test(css[start.lastIndex] ?? '') ? css[start.lastIndex]! : ''
    const from = start.lastIndex + quote.length
    const end = css.indexOf(quote || ')', from)
    const close = end < 0 ? -1 : css.indexOf(')', end)
    if (close < 0) break
    const url = css.slice(from, end).trim()
    const next = change(url)
    out += css.slice(done, found.index) + (next === url ? css.slice(found.index, close + 1) : next === null ? 'none' : `url("${next.replace(/["\\\r\n<]/g, encodeURIComponent)}")`)
    done = close + 1
    start.lastIndex = done
  }
  return out + css.slice(done)
}

/** Takes out what could load other files or, in old browsers, run code. */
export function safeCss(css: string): string {
  // Words are replaced rather than removed, so that what remains cannot join up into something new.
  const calm = css.replace(/@import/gi, '@blocked').replace(/expression\s*\(/gi, 'blocked(').replace(/(behavior|-moz-binding)\s*:/gi, 'blocked:')
  return mapCssUrls(calm, (url) => (/^(javascript|vbscript):/i.test(url) ? null : url))
}

interface Declaration { name: string; value: string; important: boolean }

/** Splits a style attribute at its semicolons, except for those in quotes and parentheses. */
function readStyle(style: string): Declaration[] {
  const found: Declaration[] = []
  const add = (piece: string) => {
    const colon = piece.indexOf(':')
    const mark = piece.lastIndexOf('!')
    const important = mark > colon && piece.slice(mark + 1).trim().toLowerCase() === 'important'
    const value = piece.slice(colon + 1, important ? mark : undefined).trim()
    const name = piece.slice(0, Math.max(0, colon)).trim().toLowerCase()
    if (/^[a-z-][\w-]*$/.test(name) && value && !/[{}]/.test(value)) found.push({ name, value, important })
  }
  let start = 0
  let quote = ''
  let depth = 0
  for (let i = 0; i < style.length; i++) {
    const c = style[i]!
    if (c === '\\') i++
    else if (quote) quote = c === quote ? '' : quote
    else if (c === '"' || c === "'") quote = c
    else if (c === '(') depth++
    else if (c === ')') depth = Math.max(0, depth - 1)
    else if (c === ';' && !depth) {
      add(style.slice(start, i))
      start = i + 1
    }
  }
  add(style.slice(start))
  return found
}

/** How strongly a selector counts: IDs before classes before element names. */
function weigh(selector: Selector[]): number {
  let weight = 0
  for (const part of selector) {
    if (part.type === 'attribute') weight += part.name === 'id' && part.ignoreCase === 'quirks' ? 1_000_000 : 1000
    else if (part.type === 'tag' || part.type === 'pseudo-element') weight += 1
    else if (part.type === 'pseudo') weight += part.name === 'where' ? 0 : Array.isArray(part.data) ? Math.max(0, ...part.data.map(weigh)) : 1000
  }
  return weight
}

/** The rules of a style sheet, except for those inside @media and the like. Reads it once from start to end. */
function readSheet(source: string): { selector: string; style: string }[] {
  // Outlook puts its style sheets into HTML comments.
  const css = source.replace(/<!--|-->/g, ' ').replace(/\/\*[^]*?(\*\/|$)/g, ' ')
  const rules: { selector: string; style: string }[] = []
  let start = 0
  let open = 0
  let depth = 0
  const close = (end: number) => {
    const selector = css.slice(start, open).trim()
    if (selector && !selector.startsWith('@')) rules.push({ selector, style: css.slice(open + 1, end) })
    start = end + 1
  }
  for (let i = 0; i < css.length; i++) {
    const c = css[i]
    if (c === '\\') i++
    else if (c === '"' || c === "'") {
      // A string ends with its quote, or, when that is missing, with the line.
      for (i++; i < css.length && css[i] !== c && css[i] !== '\n'; i++) if (css[i] === '\\') i++
    } else if (c === '{') {
      if (!depth++) open = i
    } else if (c === '}') {
      if (depth <= 1) depth ? close(i) : (start = i + 1)
      depth = Math.max(0, depth - 1)
    } else if (c === ';' && !depth) start = i + 1
  }
  if (depth) close(css.length)
  return rules
}

interface Rule { matches: (el: Element) => boolean; weight: number; declarations: Declaration[] }

function rulesOf(sheet: Element): Rule[] {
  if (!['', 'all', 'screen'].includes((sheet.attribs.media ?? '').trim().toLowerCase())) return []
  const rules: Rule[] = []
  for (const { selector: list, style } of readSheet(textOf(sheet))) {
    const declarations = readStyle(style)
    if (!declarations.length) continue
    let selectors: Selector[][] = []
    try {
      selectors = readSelector(list)
    } catch {
      // A mistake in the list. Browsers ignore the whole rule as well.
    }
    for (const selector of selectors)
      try {
        rules.push({ matches: compile<AnyNode, Element>([selector]), weight: weigh(selector), declarations })
      } catch {
        // For something that cannot carry a style itself, such as ::before.
      }
  }
  return rules
}

const TABLE = new Set(['table', 'td', 'th'])
const MAX_TESTS = 20_000_000

/**
 * Copies the rules of a page's style sheets onto the elements they are for, because many mail programs
 * ignore style sheets. Rules for certain screens or states can only live in the sheet and stay there.
 */
export function inlineStyles(page: Document): void {
  const all = elements(page)
  const rules = all.filter((el) => el.name === 'style').flatMap(rulesOf)
  if (!rules.length || rules.length * all.length > MAX_TESTS) return
  // The strongest first. Of equally strong rules, the later one counts.
  rules.reverse().sort((a, b) => b.weight - a.weight)
  const body = all.findIndex((el) => el.name === 'body')
  for (const el of all.slice(Math.max(0, body))) {
    const matching = rules.filter((rule) => rule.matches(el))
    if (!matching.length) continue
    const own = readStyle(el.attribs.style ?? '')
    /** What is settled already, and whether as !important. */
    const settled = new Map<string, Declaration>()
    const settle = (list: Declaration[]) => {
      for (const d of list) if (!settled.get(d.name)?.important) settled.set(d.name, d)
    }
    settle(own)
    const kept: Declaration[][] = []
    for (const rule of matching) {
      const news = rule.declarations.filter((d) => !settled.has(d.name) || (d.important && !settled.get(d.name)!.important))
      kept.unshift(news)
      settle(news)
    }
    el.attribs.style = [...kept.flat(), ...own].map((d) => `${d.name}:${d.value}${d.important ? '!important' : ''}`).join(';')
    // Outlook on Windows trusts attributes more than styles when it lays out tables and pictures.
    const width = settled.get('width')?.value ?? ''
    const table = TABLE.has(el.name)
    if (!el.attribs.width && (table || el.name === 'img')) {
      if (/^\d+(\.\d+)?px$/.test(width)) el.attribs.width = String(Math.round(Number.parseFloat(width)))
      else if (table && /^\d+(\.\d+)?%$/.test(width)) el.attribs.width = width
    }
    const color = settled.get('background-color')?.value ?? ''
    if (table && !el.attribs.bgcolor && /^#[0-9a-f]{6}$/i.test(color)) el.attribs.bgcolor = color
  }
}
