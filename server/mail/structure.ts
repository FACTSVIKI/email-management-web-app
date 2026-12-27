import iconv from 'iconv-lite'
import type { FetchMessageObject, MessageAddressObject, MessageStructureObject } from 'imapflow'
import type { Address, Provider } from '../../shared/types.ts'
import { bodyOf, readPage, roughText, textOf } from '../lib/dom.ts'
import { mimeFor, safeName } from '../lib/files.ts'
import { cut } from '../lib/text.ts'

export interface TextPart { part: string; encoding: string; charset: string; size: number }
export interface FilePart { part: string; name: string; mime: string; size: number; cid: string | null; inline: boolean }
/** Which parts of a message hold its text and which are files, worked out once from its outline. */
export interface Parts { segments: { html?: TextPart; text?: TextPart }[]; files: FilePart[] }

// More than any real message has. Whoever sends one with more gets the first ones shown.
const MOST = { segments: 8, files: 500, addresses: 500 }

const bytesOf = (node: MessageStructureObject) => (node.encoding === 'base64' ? Math.floor((node.size ?? 0) * 0.73) : (node.size ?? 0))

export function describeParts(root: MessageStructureObject | undefined): Parts {
  const segments: Parts['segments'] = []
  const files: FilePart[] = []
  if (!root) return { segments, files }
  const text = (node: MessageStructureObject): TextPart => ({ part: node.part ?? '1', encoding: (node.encoding ?? '7bit').toLowerCase(), charset: (node.parameters?.charset ?? 'utf-8').toLowerCase(), size: node.size ?? 0 })
  const isText = (node: MessageStructureObject) => /^text\/(plain|html)$/.test(node.type) && node.disposition !== 'attachment' && !node.dispositionParameters?.filename

  const file = (node: MessageStructureObject, related: boolean) => {
    if (files.length >= MOST.files) return
    const forwarded = node.type === 'message/rfc822'
    const named = node.dispositionParameters?.filename ?? node.parameters?.name ?? (forwarded ? `${node.envelope?.subject || 'Message'}.eml` : '')
    const fallback = node.type.startsWith('image/') ? `image.${node.type.split('/')[1]!.replace('jpeg', 'jpg')}` : node.type === 'text/calendar' ? 'invite.ics' : node.type === 'text/html' ? 'page.html' : 'attachment'
    const name = safeName(named, fallback)
    files.push({ part: node.part ?? '1', name, mime: forwarded ? 'message/rfc822' : mimeFor(name, node.type), size: bytesOf(node), cid: cut(node.id?.replace(/^<|>$/g, '') ?? '', 500) || null, inline: node.disposition === 'inline' || related })
  }

  /** Finds the best HTML and plain version inside a multipart/alternative; anything else in there is a file. */
  const alternative = (node: MessageStructureObject, segment: Parts['segments'][number], related = false): void => {
    for (const child of node.childNodes ?? []) {
      if (child.type.startsWith('multipart/')) alternative(child, segment, child.type === 'multipart/related')
      else if (isText(child) && child.type === 'text/html' && !segment.html) segment.html = text(child)
      else if (isText(child) && child.type === 'text/plain' && !segment.text) segment.text = text(child)
      else file(child, related)
    }
  }

  const walk = (node: MessageStructureObject, related = false): void => {
    if (node.type === 'multipart/alternative' && segments.length < MOST.segments) {
      const segment: Parts['segments'][number] = {}
      alternative(node, segment)
      if (segment.html || segment.text) segments.push(segment)
    } else if (node.type.startsWith('multipart/')) for (const child of node.childNodes ?? []) walk(child, node.type === 'multipart/related')
    else if (isText(node) && segments.length < MOST.segments) segments.push(node.type === 'text/html' ? { html: text(node) } : { text: text(node) })
    else file(node, related)
  }
  walk(root)
  return { segments, files: files.filter((f) => !/^(application\/pgp-signature|application\/(x-)?pkcs7-signature)$/.test(f.mime)) }
}

export function decodeCharset(data: Buffer, charset: string): string {
  const name = charset.replace(/^cs/i, '')
  return iconv.encodingExists(name) ? iconv.decode(data, name) : data.toString('utf8')
}

/** Decodes the first piece of a part, which may stop in the middle of a character or a line. */
function decodeStart(data: Buffer, part: TextPart): string {
  let raw = data
  if (part.encoding === 'base64') {
    const clean = data.toString('latin1').replace(/[^A-Za-z0-9+/]/g, '')
    raw = Buffer.from(clean.slice(0, clean.length - (clean.length % 4)), 'base64')
  } else if (part.encoding === 'quoted-printable') {
    const text = data.toString('latin1').replace(/=\r?\n/g, '').replace(/=[0-9a-f]?$/i, '')
    raw = Buffer.from(text.replace(/=([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1')
  }
  return decodeCharset(raw, part.charset).replace(/\ufffd+$/, '')
}

export function snippetFrom(data: Buffer, part: TextPart, isHtml: boolean): string {
  let text = decodeStart(data, part)
  if (isHtml) {
    text = text.replace(/<(style|script|title|head)\b[\s\S]*?(<\/\1>|$)/gi, ' ').replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    try {
      text = textOf(bodyOf(readPage(text.replace(/<(br|\/p|\/div|\/td|\/h\d|\/li)\b/gi, ' $&'))))
    } catch {
      text = roughText(text)
    }
  } else {
    // The line that introduces a quoted message, and the quote itself, say nothing new.
    text = text.replace(/^>.*$/gm, ' ').replace(/[[(<]?https?:\/\/\S{40,}/g, ' ')
  }
  text = text
    .replace(/[\u00ad\u034f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/g, '')
    .replace(/[\s\u00a0\u2007\u3164\uffa0]+/g, ' ')
    .replace(/^[\s\-=_*|]+/, '')
    .trim()
  return cut(text, 240)
}

export const toAddresses = (list: MessageAddressObject[] | undefined): Address[] =>
  (list ?? []).slice(0, MOST.addresses).filter((a) => a.address).map((a) => ({ name: cut((a.name ?? '').replace(/^["']|["']$/g, '').trim(), 200), email: cut(a.address!.trim().toLowerCase(), 255) }))

// The server that received the message stamps its verdict on top. Only stamps from servers we know are believed.
const TRUSTED_STAMP: Record<Provider, RegExp | null> = { gmail: /^mx\.google\.com$/, yahoo: /(^|\.)yahoo\.com$/, yandex: /(^|\.)yandex\.(ru|net|com)$/, custom: null }

/** True when the receiving service confirmed that the message really comes from the domain in its From line. */
export function passedChecks(message: FetchMessageObject, provider: Provider, fromEmail: string): boolean {
  const trusted = TRUSTED_STAMP[provider]
  if (!trusted || !message.headers) return false
  const headers = message.headers.subarray(0, 65_536).toString('latin1').replace(/\r?\n[ \t]+/g, ' ')
  const stamp = headers.split('\n').find((line) => /^authentication-results:/i.test(line))?.slice('authentication-results:'.length, 8000).toLowerCase() ?? ''
  const end = stamp.indexOf(';')
  if (end < 0 || !trusted.test(stamp.slice(0, end).trim().split(/\s/)[0]!)) return false
  const domain = fromEmail.split('@')[1] ?? ''
  const verdict = stamp.slice(end + 1)
  if (/\bdmarc=pass\b/.test(verdict)) return true
  const signedBy = [...verdict.matchAll(/\bdkim=pass\b[^;]*?\bheader\.(?:d|i)=@?([\w.-]+)/g)].map((m) => m[1]!)
  return signedBy.some((d) => d === domain || domain.endsWith('.' + d))
}
