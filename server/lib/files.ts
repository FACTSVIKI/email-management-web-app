import fs from 'node:fs'
import path from 'node:path'
import { config } from '../config.ts'
import { cut } from './text.ts'

/** Everything the app keeps on disk lives under the data folder. Nothing in it is served directly. */
const folder = (name: string) => {
  const dir = path.join(config.dataDir, name)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}
export const dirs = {
  uploads: folder('uploads'),
  avatars: folder('avatars'),
  brand: folder('brand'),
  documents: folder('documents'),
  thumbs: folder('thumbs'),
  tmp: folder('tmp'),
}

/** Joins a stored name to its folder, refusing anything that is not a plain file name. */
export function inside(dir: string, name: string): string {
  if (!/^[\w.-]+$/.test(name) || name.startsWith('.')) throw new Error('Unexpected file name')
  return path.join(dir, name)
}

export const remove = (file: string) => fs.promises.rm(file, { force: true }).catch(() => {})

/** A name that is safe to show, to put in a header and to save on any system. */
export function safeName(name: string, fallback = 'file'): string {
  // Strangers choose names too. Of an endless one, only the start and the ending matter.
  const cleaned = (name.length > 1000 ? name.slice(0, 800) + name.slice(-200) : name)
    .toWellFormed()
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
  if (cleaned.length <= 200) return cleaned || fallback
  const ext = cut(path.extname(cleaned), 20)
  return cut(cleaned, 200 - ext.length) + ext
}

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml', heic: 'image/heic', ico: 'image/x-icon', tif: 'image/tiff', tiff: 'image/tiff',
  pdf: 'application/pdf', txt: 'text/plain', log: 'text/plain', md: 'text/markdown', csv: 'text/csv', tsv: 'text/tab-separated-values', html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', ts: 'text/x-typescript', tsx: 'text/x-typescript', jsx: 'text/javascript',
  json: 'application/json', xml: 'application/xml', yml: 'application/yaml', yaml: 'application/yaml', ics: 'text/calendar', vcf: 'text/vcard', eml: 'message/rfc822', py: 'text/x-python', php: 'text/x-php', sql: 'text/x-sql', sh: 'text/x-shellscript', ini: 'text/plain', env: 'text/plain',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', rtf: 'application/rtf',
  zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed', gz: 'application/gzip', tar: 'application/x-tar',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', avi: 'video/x-msvideo', mkv: 'video/x-matroska',
}
export const extension = (name: string) => path.extname(name).slice(1).toLowerCase()

/** Trusts a specific declared type, and falls back to the file extension for generic ones. */
export function mimeFor(name: string, declared?: string | null): string {
  const clean = (declared ?? '').split(';')[0]!.trim().toLowerCase()
  if (/^[\w.+-]+\/[\w.+-]+$/.test(clean) && clean !== 'application/octet-stream' && clean !== 'binary/octet-stream') return clean
  return TYPES[extension(name)] ?? 'application/octet-stream'
}

// Types a browser would open as a page or a script. They always leave here as plain data. Text does too: firewalls of
// hosting companies read along and refuse an answer in which they find a line of code or a database error.
const PAGE = /^text\/|[/+]xml$|xhtml|javascript/
// Types a browser can show without running anything from the file.
const INLINE = /^(image\/(png|jpeg|gif|webp|avif|bmp|x-icon)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf)$/

/** Headers for sending someone's file back to them without letting it act as a page of this site. */
export function fileHeaders(rawName: string, mime: string, wantInline: boolean): Record<string, string> {
  const name = rawName.toWellFormed()
  const inline = wantInline && INLINE.test(mime)
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, '_')
  return {
    'Content-Type': !inline && PAGE.test(mime) ? 'application/octet-stream' : mime,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`,
    'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=300',
  }
}
