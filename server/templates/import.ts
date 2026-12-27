import { unzip, type Unzipped } from 'fflate'
import { decodeCharset } from '../mail/structure.ts'
import { mailPicture } from '../storage/thumbs.ts'
import { badRequest } from '../lib/errors.ts'
import { extension, mimeFor } from '../lib/files.ts'
import { mapCssUrls } from '../lib/css.ts'
import { html as inHelper } from '../lib/html-jobs.ts'
import { fetchPublic } from '../lib/net-guard.ts'

export const MAX_HTML = 8 * 1024 * 1024
export interface Imported { html: string; name: string }

/** Finds the character set a page declares, so accented letters survive the import. */
function readHtml(data: Buffer | Uint8Array, header = ''): string {
  const bytes = Buffer.from(data)
  const head = bytes.subarray(0, 4096).toString('latin1')
  const charset = header.match(/charset=["']?([\w-]+)/i)?.[1] ?? head.match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? 'utf-8'
  return decodeCharset(bytes, charset)
}

async function finish(source: string, files: Parameters<typeof inHelper.importPage>[1], fallbackName: string): Promise<Imported> {
  if (!/<[a-z!]/i.test(source)) throw badRequest('There is no HTML in that file.')
  const { html, title } = await inHelper.importPage(source, files)
  if (html.length > MAX_HTML) throw badRequest('That template is too large. Use smaller pictures and try again.')
  return { html, name: title || fallbackName }
}

export const importHtml = (data: Buffer, fileName: string): Promise<Imported> => finish(readHtml(data), {}, fileName.replace(/\.[^.]+$/, '') || 'Imported template')

const unpack = (data: Buffer) =>
  new Promise<Unzipped>((resolve, reject) => {
    let total = 0
    unzip(
      data,
      {
        // Sizes are checked before anything is unpacked, so a small file cannot blow up into a huge one.
        filter(file) {
          if (file.name.startsWith('__MACOSX/') || file.name.endsWith('/') || !/\.(html?|css|png|jpe?g|gif|webp|svg|bmp)$/i.test(file.name)) return false
          total += file.originalSize
          return total <= 40 * 1024 * 1024
        },
      },
      (error, files) => (error ? reject(badRequest('That zip file could not be opened.')) : total > 40 * 1024 * 1024 ? reject(badRequest('That zip file holds more than 40 MB. Use smaller pictures.')) : resolve(files)),
    )
  })

/** Export files from template editors: one page plus a folder of pictures, which become part of the template. */
export async function importZip(data: Buffer, fileName: string): Promise<Imported> {
  const files = await unpack(data)
  const pages = Object.keys(files).filter((name) => /\.html?$/i.test(name))
  const page = pages.sort((a, b) => Number(/(^|\/)index\.html?$/i.test(b)) - Number(/(^|\/)index\.html?$/i.test(a)) || a.split('/').length - b.split('/').length || files[b]!.length - files[a]!.length)[0]
  if (!page) throw badRequest('There is no HTML page in that zip file.')
  const names = new Map(Object.keys(files).map((name) => [name.toLowerCase(), name]))
  /** Finds what an address in the file `from` points to. */
  const locate = (value: string, from: string): string | null => {
    if (/^\s*([a-z][a-z0-9+.-]*:|\/\/|#|\{\{)/i.test(value)) return null
    const parts = from.split('/').slice(0, -1)
    for (const piece of safeDecode(value.trim().split(/[?#]/)[0]!).split('/')) {
      if (piece === '..') parts.pop()
      else if (piece && piece !== '.') parts.push(piece)
    }
    const wanted = parts.join('/')
    return Object.hasOwn(files, wanted) ? wanted : (names.get(wanted.toLowerCase()) ?? null)
  }
  const ready = new Map<string, string | null>()
  const picture = async (name: string): Promise<string | null> => {
    if (!ready.has(name)) {
      const small = await mailPicture(Buffer.from(files[name]!), mimeFor(name))
      ready.set(name, small ? `data:${small.mime};base64,${small.data.toString('base64')}` : null)
    }
    return ready.get(name)!
  }
  /** For every address that leads to a picture in the zip file, that picture itself. */
  const picturesFor = async (addresses: Iterable<string>, from: string): Promise<Map<string, string>> => {
    const found = new Map<string, string>()
    for (const address of addresses) {
      const name = locate(address, from)
      const data = name && (await picture(name))
      if (data) found.set(address, data)
    }
    return found
  }
  const source = readHtml(files[page]!)
  const asked = await inHelper.outline(source)
  const styleSheets = new Map<string, string>()
  for (const address of asked.styleSheets) {
    const name = locate(address, page)
    if (!name) continue
    // Addresses in a style sheet count from where that file lies, not from the page.
    const css = decodeCharset(Buffer.from(files[name]!), 'utf-8')
    const addresses = new Set<string>()
    mapCssUrls(css, (url) => (addresses.add(url), url))
    const pictures = await picturesFor(addresses, name)
    styleSheets.set(address, mapCssUrls(css, (url) => pictures.get(url) ?? url))
  }
  return finish(source, { styleSheets, pictures: await picturesFor(asked.pictures, page) }, fileName.replace(/\.zip$/i, '') || 'Imported template')
}
const safeDecode = (value: string) => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** A template that is online: the page, with its style sheets pulled in and its pictures left where they are. */
export async function importUrl(address: string): Promise<Imported> {
  const page = await fetchPublic(address, { bytes: 3 * 1024 * 1024, accept: 'text/html,application/xhtml+xml' })
  if (!/html/i.test(page.type) && !/<html|<table|<body/i.test(page.body.subarray(0, 4096).toString('latin1'))) throw badRequest('That address does not lead to an HTML page.')
  const source = readHtml(page.body, page.type)
  const styleSheets = new Map<string, string>()
  for (const address of (await inHelper.outline(source)).styleSheets.slice(0, 6)) {
    if (!URL.canParse(address, page.url)) continue
    const url = new URL(address, page.url)
    if (!/^https?:$/.test(url.protocol) || url.hostname === 'fonts.googleapis.com') continue
    const sheet = await fetchPublic(url.href, { bytes: 300 * 1024, accept: 'text/css' }).catch(() => null)
    if (sheet) styleSheets.set(address, mapCssUrls(sheet.body.toString('utf8'), (link) => (/^(data:|#)/i.test(link) || !URL.canParse(link, sheet.url) ? link : new URL(link, sheet.url).href)))
  }
  return finish(source, { base: page.url, styleSheets }, new URL(page.url).hostname)
}

export async function importFile(data: Buffer, fileName: string): Promise<Imported> {
  if (extension(fileName) === 'zip' || data.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4]))) return importZip(data, fileName)
  if (/^(html?|txt|xhtml)$/.test(extension(fileName))) return importHtml(data, fileName)
  throw badRequest('Choose an .html file, or a .zip exported from another template editor.')
}
