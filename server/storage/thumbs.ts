import fs from 'node:fs'
import { config } from '../config.ts'
import { dirs, inside } from '../lib/files.ts'

type Sharp = (typeof import('sharp'))['default']
// The picture library is optional: some small hosts cannot install it, and everything else still works.
const sharp: Promise<Sharp | null> = import('sharp')
  .then(({ default: lib }) => {
    // It would use every processor and keep pictures in memory. One site on a shared machine may not.
    if (config.hosted) lib.concurrency(1), lib.cache(false)
    return lib
  })
  .catch(() => null)

export const canThumb = (mime: string) => /^image\/(jpeg|png|webp|gif|avif|tiff|svg\+xml)$/.test(mime)

/** A small preview, turned the right way up. Null when the picture cannot be read. */
export async function makeThumb(source: string | Buffer, size = 480): Promise<Buffer | null> {
  const lib = await sharp
  if (!lib) return null
  try {
    // Read into memory first: a drawing opened from a path could refer to other files next to it.
    const data = typeof source === 'string' ? await fs.promises.readFile(source) : source
    return await lib(data, { limitInputPixels: 120_000_000, failOn: 'none' }).rotate().resize(size, size, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer()
  } catch {
    return null
  }
}

/** Profile pictures: re-encoded, so nothing but the picture itself is kept. */
export async function squarePicture(source: string, size: number): Promise<Buffer | null> {
  const lib = await sharp
  const data = await fs.promises.readFile(source)
  // The pages of the app send them small and square already, which has to do where the library is missing.
  if (!lib) return data.length < 1_500_000 && /^(\x89PNG|\xff\xd8\xff|RIFF.{4}WEBP)/s.test(data.toString('latin1', 0, 12)) ? data : null
  try {
    return await lib(data, { limitInputPixels: 80_000_000, failOn: 'none' }).rotate().resize(size, size, { fit: 'cover' }).webp({ quality: 86 }).toBuffer()
  } catch {
    return null
  }
}

export async function cachedThumb(key: string, make: () => Promise<Buffer | null>): Promise<Buffer | null> {
  const file = inside(dirs.thumbs, `${key}.webp`)
  const saved = await fs.promises.readFile(file).catch(() => null)
  if (saved) return saved
  const data = await make()
  if (data) await fs.promises.writeFile(file, data, { mode: 0o600 })
  return data
}

/** A picture that every mail program can show: at most 1280 pixels wide, as JPEG, PNG or GIF. */
export async function mailPicture(data: Buffer, mime: string): Promise<{ mime: string; data: Buffer } | null> {
  if (mime === 'image/gif') return { mime, data }
  const lib = await sharp
  if (!lib) return /^image\/(png|jpeg|webp)$/.test(mime) ? { mime, data } : null
  try {
    const source = lib(data, { limitInputPixels: 80_000_000, failOn: 'none', ...(mime === 'image/svg+xml' ? { density: 144 } : {}) }).rotate()
    const { width = 0, hasAlpha } = await source.metadata()
    if (width <= 1280 && /^image\/(png|jpeg)$/.test(mime)) return { mime, data }
    const sized = source.resize({ width: 1280, withoutEnlargement: true })
    return hasAlpha || mime === 'image/png' ? { mime: 'image/png', data: await sized.png({ palette: true, quality: 90 }).toBuffer() } : { mime: 'image/jpeg', data: await sized.jpeg({ quality: 84 }).toBuffer() }
  } catch {
    return null
  }
}
