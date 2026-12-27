import type { ChildNode, Document, Element } from 'domhandler'
import { normalizePlaceholders } from '../../shared/placeholders.ts'
import { inlineStyles, mapCssUrls, safeCss } from './css.ts'
import { allNodes, bodyOf, create, drop, elements, headOf, prepend, readFragment, readPage, replaceAll, setStyleSheet, textOf, write } from './dom.ts'
import { escapeHtml } from './escape.ts'
import { toText } from './plain-text.ts'
import { cut } from './text.ts'

/**
 * Everything the app does with HTML that other people may have written.
 * The server calls these through html-jobs.ts, which runs them in a thread of their own.
 */

const URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'background', 'poster', 'xlink:href', 'formaction', 'data', 'cite', 'longdesc', 'lowsrc', 'dynsrc'])
// <noscript> and <template> are here because a browser may read their content in another way than this does.
const ACTIVE = new Set(['script', 'noscript', 'template', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'base', 'portal', 'foreignobject', 'animate', 'set'])
const NOT_IN_MAIL = new Set(['link', 'meta', 'title', 'audio', 'video', 'source', 'track', 'svg', 'math', 'input', 'select', 'textarea'])

const isWholePage = (source: string) => /<html[\s>]|<body[\s>]|<!doctype/i.test(source)
const isElsewhere = (url: string) => /^\s*(https?:)?\/\//i.test(url)
const isStylesheet = (el: Element) => el.name === 'link' && /(^|\s)stylesheet(\s|$)/i.test(el.attribs.rel ?? '') && Boolean(el.attribs.href)

function safeUrl(value: string, attribute: string): boolean {
  // Browsers ignore control characters and spaces inside a scheme, so they are ignored here too.
  // eslint-disable-next-line no-control-regex
  const url = value.slice(0, 4000).replace(/[\u0000-\u0020\u007f-\u00a0]/g, '').toLowerCase()
  const scheme = url.match(/^([a-z][a-z0-9+.-]*):/)?.[1]
  if (!scheme) return true
  if (['http', 'https', 'cid'].includes(scheme)) return true
  if (scheme === 'data') return ['src', 'background', 'poster'].includes(attribute) && /^data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml|avif)[;,]/.test(url)
  return attribute === 'href' && ['mailto', 'tel', 'sms'].includes(scheme)
}

/** Takes out anything that could run or reach out by itself. Layout, styles and comments are kept. */
function disarm(page: Document): void {
  const gone: ChildNode[] = []
  for (const el of elements(page)) {
    const refreshes = el.name === 'meta' && el.attribs['http-equiv'] && !/^(content-type|x-ua-compatible)$/i.test(el.attribs['http-equiv'])
    if (ACTIVE.has(el.name.toLowerCase()) || refreshes) {
      gone.push(el)
      continue
    }
    for (const [name, value] of Object.entries(el.attribs)) {
      const lower = name.toLowerCase()
      if (lower.startsWith('on') || lower === 'srcdoc' || lower === 'ping' || (URL_ATTRIBUTES.has(lower) && !safeUrl(value, lower))) delete el.attribs[name]
      else if (lower === 'style') el.attribs[name] = safeCss(value)
    }
    if (el.name === 'style') setStyleSheet(el, safeCss(textOf(el)))
  }
  drop(gone)
}

/** Lets `change` have a look at every address of a style sheet or style attribute in the page. */
function mapStyles(page: Document, change: (url: string) => string | null): void {
  for (const el of elements(page)) {
    if (el.attribs.style) el.attribs.style = mapCssUrls(el.attribs.style, change)
    if (el.name === 'style') setStyleSheet(el, mapCssUrls(textOf(el), change))
  }
}

export interface MailHtml {
  html: string
  hasRemoteContent: boolean
  /** Content-IDs of pictures that the message shows inside its text. */
  usedCids: string[]
}

/** Makes received HTML safe to show. `pictures` says for each Content-ID where that picture can be loaded from. */
export function cleanMail(source: string, pictures: Map<string, string>): MailHtml {
  const page = readPage(source)
  disarm(page)
  drop(allNodes(page).filter((node) => node.type === 'comment' || ('name' in node && NOT_IN_MAIL.has(node.name))))
  const usedCids = new Set<string>()
  let hasRemoteContent = false
  /** Where a picture is loaded from, or null when it did not come along. */
  const locate = (value: string): string | null => {
    if (!/^\s*cid:/i.test(value)) {
      if (!isElsewhere(value)) return value
      hasRemoteContent = true
      return value.trim().replace(/^\/\//, 'https://')
    }
    const cid = safeDecode(value.trim().slice(4))
    if (pictures.has(cid)) usedCids.add(cid)
    return pictures.get(cid) ?? null
  }
  for (const el of elements(page)) {
    if (el.name === 'form') el.name = 'div'
    if (el.name === 'button') el.name = 'span'
    delete el.attribs.action
    delete el.attribs.formaction
    for (const attribute of ['src', 'background', 'poster']) {
      const url = el.attribs[attribute] ? locate(el.attribs[attribute]) : null
      if (url) el.attribs[attribute] = url
      else delete el.attribs[attribute]
    }
    if (/(^|[\s,])(https?:)?\/\//i.test(el.attribs.srcset ?? '')) hasRemoteContent = true
    if (el.name !== 'a' && el.name !== 'area') continue
    if (!el.attribs.href) delete el.attribs.target
    else if (!el.attribs.href.trim().startsWith('#')) Object.assign(el.attribs, { target: '_blank', rel: 'noopener noreferrer nofollow' })
  }
  mapStyles(page, locate)
  return { html: write(page), hasRemoteContent, usedCids: [...usedCids] }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Templates keep their structure, comments for Outlook and styles; only active content is removed. */
export function cleanTemplate(source: string): string {
  const page = isWholePage(source) ? readPage(source) : readFragment(source)
  disarm(page)
  return write(page).trim()
}

/** Moves a message's own style rules onto its elements and returns only what sits inside <body>. */
export function quote(source: string): string {
  const page = readPage(source)
  inlineStyles(page)
  drop(elements(page).filter((el) => ['style', 'title', 'link', 'meta'].includes(el.name)))
  const body = bodyOf(page) as Element
  const style = [body.attribs?.style, body.attribs?.bgcolor ? `background-color:${body.attribs.bgcolor}` : ''].filter(Boolean).join(';')
  return style ? `<div style="${escapeHtml(style)}">${write(body)}</div>` : write(body)
}

/* ---------- Messages on their way out ---------- */

const isLocal = (url: string | undefined): url is string => /^\s*(data:|\/api\/)/i.test(url ?? '')

/** The pictures of a message that only exist inside this app. */
export const localPictures = (source: string): string[] => [...new Set(elements(readPage(source)).flatMap((el) => [el.attribs.src, el.attribs.background]).filter(isLocal))]

/**
 * Gets a message ready to leave: local pictures point to attachments (`cids` has the ID for each),
 * style sheets are copied onto the elements, and a plain fragment gets a full page around it.
 */
export function prepareOutgoing(source: string, cids: Map<string, string>): { html: string; text: string } {
  const page = readPage(source)
  disarm(page)
  for (const el of elements(page)) {
    delete el.attribs['data-np']
    delete el.attribs.contenteditable
    for (const attribute of ['src', 'background']) {
      if (!isLocal(el.attribs[attribute])) continue
      const cid = cids.get(el.attribs[attribute])
      if (cid) el.attribs[attribute] = `cid:${cid}`
      else delete el.attribs[attribute]
    }
  }
  inlineStyles(page)
  const text = toText(page)
  if (!/<html[\s>]/i.test(source)) {
    const sheets = elements(page).filter((el) => el.name === 'style' && (el.parent as Element | null)?.name === 'head')
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${sheets.map((el) => `<style>${textOf(el)}</style>`).join('')}</head><body><div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1d1d1f">${write(bodyOf(page))}</div></body></html>`
    return { html, text }
  }
  // It leaves as UTF-8, whatever it was written in.
  drop(elements(page).filter((el) => el.name === 'meta' && ('charset' in el.attribs || /^content-type$/i.test(el.attribs['http-equiv'] ?? ''))))
  prepend(headOf(page) ?? page, create('meta', { charset: 'utf-8' }))
  return { html: write(page), text }
}

/* ---------- Templates from elsewhere ---------- */

const full = (value: string, base: string | undefined): string => {
  const url = value.trim()
  return !base || !url || /^(#|[a-z][a-z0-9+.-]*:|\{\{)/i.test(url) || !URL.canParse(url, base) ? value : new URL(url, base).href
}

/** What an imported page asks for besides itself, written the way the page writes it. */
export function outline(source: string): { styleSheets: string[]; pictures: string[] } {
  const page = readPage(normalizePlaceholders(source))
  const pictures = new Set<string>()
  const styleSheets = new Set<string>()
  for (const el of elements(page)) {
    if (isStylesheet(el)) styleSheets.add(el.attribs.href!)
    for (const value of [el.attribs.src, el.attribs.background]) if (value) pictures.add(value)
  }
  mapStyles(page, (url) => {
    pictures.add(url)
    return url
  })
  return { styleSheets: [...styleSheets], pictures: [...pictures] }
}

/** An invisible picture that tells the maker of a template when it is opened. */
function isTracker(el: Element): boolean {
  if (el.name !== 'img' || !isElsewhere(el.attribs.src ?? '')) return false
  const style = (el.attribs.style ?? '').toLowerCase().replace(/\s+/g, '')
  const side = (name: 'width' | 'height') => Number.parseFloat(style.match(new RegExp(`(?:^|;)${name}:([\\d.]+)(?:px)?(?:!important)?(?:;|$)`))?.[1] ?? el.attribs[name] ?? 'NaN')
  return (side('width') <= 1 && side('height') <= 1) || /display:none|visibility:hidden/.test(style)
}

/**
 * Turns a page from elsewhere into a template: with its style sheets and pictures inside, as far as
 * they are given, full addresses for the rest, this app's placeholders, and nothing that is active.
 */
export function importPage(source: string, files: { base?: string; styleSheets?: Map<string, string>; pictures?: Map<string, string> }): { html: string; title: string } {
  const page = readPage(normalizePlaceholders(source))
  const change = (url: string) => files.pictures?.get(url) ?? full(url, files.base)
  const sheets = new Map<ChildNode, ChildNode | null>()
  for (const el of elements(page)) {
    const css = isStylesheet(el) ? files.styleSheets?.get(el.attribs.href!) : undefined
    if (css !== undefined) {
      const style = create('style')
      setStyleSheet(style, css)
      sheets.set(el, style)
    }
    for (const attribute of ['src', 'background']) if (el.attribs[attribute]) el.attribs[attribute] = change(el.attribs[attribute])
    if (el.attribs.href) el.attribs.href = full(el.attribs.href, files.base)
  }
  mapStyles(page, change)
  replaceAll(sheets)
  disarm(page)
  drop(elements(page).filter(isTracker))
  const title = elements(page).find((el) => el.name === 'title')
  return { html: write(page).trim(), title: title ? cut(textOf(title).replace(/\s+/g, ' ').trim(), 160) : '' }
}

export const jobs = { cleanMail, cleanTemplate, quote, localPictures, prepareOutgoing, outline, importPage }
