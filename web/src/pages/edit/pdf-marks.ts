import { degrees, LineCapStyle, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage } from 'pdf-lib'
import type { PDFDocumentProxy } from '@/lib/pdf'

/** Everything is placed in points from the top left of a page as it was when the file was opened. `turn` is how far the page was turned then, so that additions read upright. */
export type Turn = 0 | 90 | 180 | 270
export type Face = 'sans' | 'serif' | 'mono'
export interface TextMark { kind: 'text'; id: number; x: number; y: number; turn: Turn; text: string; size: number; color: string; face: Face; bold: boolean }
export interface PenMark { kind: 'pen'; id: number; points: number[]; color: string; width: number }
export interface BoxMark { kind: 'box'; id: number; x: number; y: number; w: number; h: number; color: string; clear: boolean }
export interface PictureMark { kind: 'picture'; id: number; x: number; y: number; w: number; h: number; turn: Turn; src: string }
export type PdfMark = TextMark | PenMark | BoxMark | PictureMark
export interface PageRef { id: string; source: number; index: number; turn: Turn; w: number; h: number; marks: PdfMark[] }
export interface Source { bytes: Uint8Array; doc: PDFDocumentProxy }

export const LINE = 1.2
/** Where the first line of text sits below its top, for the three fonts every PDF reader has. */
export const FACES: Record<Face, { css: string; base: number; plain: StandardFonts; bold: StandardFonts }> = {
  sans: { css: 'Arial, Helvetica, sans-serif', base: 0.9465, plain: StandardFonts.Helvetica, bold: StandardFonts.HelveticaBold },
  serif: { css: '"Times New Roman", Times, serif', base: 0.9375, plain: StandardFonts.TimesRoman, bold: StandardFonts.TimesRomanBold },
  mono: { css: '"Courier New", Courier, monospace', base: 0.8665, plain: StandardFonts.Courier, bold: StandardFonts.CourierBold },
}
const context = document.createElement('canvas').getContext('2d')!
export function textSize(mark: Pick<TextMark, 'text' | 'size' | 'face' | 'bold'>) {
  context.font = `${mark.bold ? 'bold ' : ''}${mark.size}px ${FACES[mark.face].css}`
  const lines = mark.text.split('\n')
  return { w: Math.max(mark.size * 0.4, ...lines.map((l) => context.measureText(l).width)), h: lines.length * mark.size * LINE }
}

/** From points on the page to the screen, for a page shown turned and scaled. */
export function pageMatrix(page: PageRef, s: number): [number, number, number, number, number, number] {
  switch (page.turn) {
    case 90: return [0, s, -s, 0, s * page.h, 0]
    case 180: return [-s, 0, 0, -s, s * page.w, s * page.h]
    case 270: return [0, -s, s, 0, 0, s * page.w]
    default: return [s, 0, 0, s, 0, 0]
  }
}
export function toPage(page: PageRef, s: number, x: number, y: number): [number, number] {
  const u = x / s, v = y / s
  switch (page.turn) {
    case 90: return [v, page.h - u]
    case 180: return [page.w - u, page.h - v]
    case 270: return [page.w - v, u]
    default: return [u, v]
  }
}
export const viewSize = (page: PageRef) => (page.turn % 180 ? { w: page.h, h: page.w } : { w: page.w, h: page.h })
/** Moves a point along the reading direction of something that was added while the page was turned. */
export function along(x: number, y: number, turn: Turn, right: number, down: number): [number, number] {
  switch (turn) {
    case 90: return [x + down, y - right]
    case 180: return [x - right, y - down]
    case 270: return [x - down, y + right]
    default: return [x + right, y + down]
  }
}

const inkOf = (hex: string) => rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255)

/** Text in scripts the built-in fonts lack is drawn by the browser and placed as a sharp picture. */
async function textPicture(mark: TextMark): Promise<string> {
  const { w, h } = textSize(mark)
  const density = Math.min(6, 3000 / Math.max(w, h))
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.ceil(w * density), height: Math.ceil(h * density) })
  const c = canvas.getContext('2d')!
  c.scale(density, density)
  c.font = `${mark.bold ? 'bold ' : ''}${mark.size}px ${FACES[mark.face].css}`
  c.fillStyle = mark.color
  mark.text.split('\n').forEach((line, i) => c.fillText(line, 0, (i * LINE + FACES[mark.face].base) * mark.size))
  return canvas.toDataURL('image/png')
}

/** Writes the pages in their new order, with everything that was added, as a new PDF. */
export async function buildPdf(sources: Source[], pages: PageRef[]): Promise<Blob> {
  const originals = new Map<number, PDFDocument>()
  const open = async (n: number) => {
    let doc = originals.get(n)
    if (!doc) originals.set(n, (doc = await PDFDocument.load(sources[n]!.bytes, { updateMetadata: false })))
    return doc
  }
  const first = await open(0)
  // As long as no page came, went or moved, the file itself is changed, which keeps its links, forms and bookmarks.
  const inPlace = pages.length === first.getPageCount() && pages.every((p, i) => p.source === 0 && p.index === i)
  const out = inPlace ? first : await PDFDocument.create()
  if (!inPlace) {
    out.setTitle(first.getTitle() ?? '')
    out.setAuthor(first.getAuthor() ?? '')
    out.setSubject(first.getSubject() ?? '')
  }
  const fonts = new Map<string, PDFFont>()
  const pictures = new Map<string, PDFImage>()
  const picture = async (src: string) => {
    let image = pictures.get(src)
    if (!image) pictures.set(src, (image = await (src.startsWith('data:image/png') ? out.embedPng(src) : out.embedJpg(src))))
    return image
  }
  for (const [i, ref] of pages.entries()) {
    const page = inPlace ? out.getPage(i) : out.addPage((await out.copyPages(await open(ref.source), [ref.index]))[0])
    if (ref.marks.length) {
      const shown = await sources[ref.source]!.doc.getPage(ref.index + 1)
      const view = shown.getViewport({ scale: 1 })
      const at = (x: number, y: number) => {
        const [px, py] = view.convertToPdfPoint(x, y) as [number, number]
        return { x: px, y: py }
      }
      const drawPicture = async (src: string, m: { x: number; y: number; w: number; h: number; turn: Turn }) => {
        const [bx, by] = along(m.x, m.y, m.turn, 0, m.h)
        page.drawImage(await picture(src), { ...at(bx, by), width: m.w, height: m.h, rotate: degrees((shown.rotate + m.turn) % 360) })
      }
      for (const m of ref.marks) {
        if (m.kind === 'box') {
          const a = at(m.x, m.y), b = at(m.x + m.w, m.y + m.h)
          page.drawRectangle({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y), color: inkOf(m.color), opacity: m.clear ? 0.4 : 1 })
        } else if (m.kind === 'pen') {
          const p: { x: number; y: number }[] = []
          for (let k = 0; k < m.points.length; k += 2) p.push(at(m.points[k]!, m.points[k + 1]!))
          // The library flips paths the way SVG does, so the height is taken with its sign turned.
          const n = (v: number) => v.toFixed(2)
          let d = `M ${n(p[0]!.x)} ${n(-p[0]!.y)}`
          if (p.length === 1) d += ` L ${n(p[0]!.x + 0.01)} ${n(-p[0]!.y)}`
          for (let k = 1; k < p.length - 1; k++) d += ` Q ${n(p[k]!.x)} ${n(-p[k]!.y)} ${n((p[k]!.x + p[k + 1]!.x) / 2)} ${n(-(p[k]!.y + p[k + 1]!.y) / 2)}`
          if (p.length > 1) d += ` L ${n(p.at(-1)!.x)} ${n(-p.at(-1)!.y)}`
          page.drawSvgPath(d, { x: 0, y: 0, borderColor: inkOf(m.color), borderWidth: m.width, borderLineCap: LineCapStyle.Round })
        } else if (m.kind === 'picture') await drawPicture(m.src, m)
        else {
          const name = FACES[m.face][m.bold ? 'bold' : 'plain']
          let font = fonts.get(name)
          if (!font) fonts.set(name, (font = await out.embedFont(name)))
          try {
            m.text.split('\n').forEach((line) => font!.encodeText(line))
          } catch {
            const { w, h } = textSize(m)
            await drawPicture(await textPicture(m), { ...m, w, h })
            continue
          }
          m.text.split('\n').forEach((line, k) => {
            const [x, y] = along(m.x, m.y, m.turn, 0, (k * LINE + FACES[m.face].base) * m.size)
            if (line) page.drawText(line, { ...at(x, y), size: m.size, font, color: inkOf(m.color), rotate: degrees((shown.rotate + m.turn) % 360) })
          })
        }
      }
    }
    if (ref.turn) page.setRotation(degrees((page.getRotation().angle + ref.turn) % 360))
  }
  return new Blob([(await out.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })
}

/** A PDF with one page per picture, so that photos can be added like pages. */
export async function picturesToPdf(pictures: { src: string; w: number; h: number }[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  for (const p of pictures) {
    const image = p.src.startsWith('data:image/png') ? await doc.embedPng(p.src) : await doc.embedJpg(p.src)
    const wide = p.w > p.h
    const [w, h] = wide ? [842, 595] : [595, 842]
    const scale = Math.min((w - 56) / p.w, (h - 56) / p.h)
    doc.addPage([w, h]).drawImage(image, { x: (w - p.w * scale) / 2, y: (h - p.h * scale) / 2, width: p.w * scale, height: p.h * scale })
  }
  return doc.save()
}
export async function blankPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.addPage([595, 842])
  return doc.save()
}
export async function canChange(bytes: Uint8Array): Promise<boolean> {
  try {
    await PDFDocument.load(bytes, { updateMetadata: false })
    return true
  } catch {
    return false
  }
}
