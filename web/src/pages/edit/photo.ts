/** The picture editor's drawing. The original is never changed: every edit is a description that is painted afresh. */

export interface Pen { kind: 'pen'; color: string; width: number; clear: boolean; points: number[] }
/** `m` undoes the turn and mirroring that were in place when the text was added, so that it reads upright. */
export interface Words { kind: 'text'; id: number; text: string; color: string; back: string; size: number; bold: boolean; x: number; y: number; m: [number, number, number, number] }
export type Mark = Pen | Words
export interface Box { x: number; y: number; w: number; h: number }
export interface Look {
  turn: 0 | 90 | 180 | 270
  mirror: boolean
  tilt: number
  crop: Box
  light: number
  contrast: number
  color: number
  warmth: number
  fade: number
  marks: Mark[]
  /** Width of the saved picture, or null to keep every pixel. */
  width: number | null
}
export const WHOLE: Box = { x: 0, y: 0, w: 1, h: 1 }
export const PLAIN: Look = { turn: 0, mirror: false, tilt: 0, crop: WHOLE, light: 0, contrast: 0, color: 0, warmth: 0, fade: 0, marks: [], width: null }
export const FILTERS: { name: string; values: Pick<Look, 'light' | 'contrast' | 'color' | 'warmth' | 'fade'> }[] = [
  { name: 'Original', values: { light: 0, contrast: 0, color: 0, warmth: 0, fade: 0 } },
  { name: 'Clear', values: { light: 8, contrast: 14, color: 12, warmth: 0, fade: 0 } },
  { name: 'Golden', values: { light: 5, contrast: 6, color: 10, warmth: 34, fade: 8 } },
  { name: 'Winter', values: { light: 4, contrast: 10, color: -18, warmth: -34, fade: 6 } },
  { name: 'Film', values: { light: 2, contrast: 18, color: -14, warmth: 12, fade: 26 } },
  { name: 'Ink', values: { light: 4, contrast: 22, color: -100, warmth: 0, fade: 0 } },
  { name: 'Ash', values: { light: 6, contrast: -8, color: -100, warmth: 6, fade: 24 } },
]

type Matrix = [number, number, number, number, number, number]
export interface Size { w: number; h: number }

/** Size of the picture after turning, before cropping. */
export const frameOf = (image: Size, look: Look): Size => (look.turn % 180 ? { w: image.h, h: image.w } : image)
export const resultOf = (image: Size, look: Look): Size => {
  const frame = frameOf(image, look)
  return { w: Math.max(1, Math.round(frame.w * look.crop.w)), h: Math.max(1, Math.round(frame.h * look.crop.h)) }
}

/** From points on the original to points in the turned frame. */
export function matrixOf(image: Size, look: Look): Matrix {
  const frame = frameOf(image, look)
  const flip = look.mirror ? -1 : 1
  const angle = ((look.turn + look.tilt * flip) * Math.PI) / 180
  const tilt = (Math.abs(look.tilt) * Math.PI) / 180
  // A tilted picture is enlarged just enough to leave no empty corners.
  const zoom = Math.cos(tilt) + Math.sin(tilt) * Math.max(frame.w / frame.h, frame.h / frame.w)
  const cos = Math.cos(angle) * zoom
  const sin = Math.sin(angle) * zoom
  // Mirroring happens last, as seen by the person, whatever way the picture was turned before.
  const a = cos * flip, b = sin, c = -sin * flip, d = cos
  return [a, b, c, d, frame.w / 2 - (a * image.w) / 2 - (c * image.h) / 2, frame.h / 2 - (b * image.w) / 2 - (d * image.h) / 2]
}
export const apply = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
export function invert([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det]
}
export const scaleOf = (m: Matrix) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))
/** The part of a matrix that makes text added now stand upright. */
export function upright(m: Matrix): Words['m'] {
  const i = invert(m)
  const s = scaleOf(i)
  return [i[0] / s, i[1] / s, i[2] / s, i[3] / s]
}

/** A quarter turn to the right, as seen on screen. In a mirrored picture that means turning the original the other way. */
export const turned = (look: Look): Look => {
  const { x, y, w, h } = look.crop
  return { ...look, turn: ((look.turn + (look.mirror ? 270 : 90)) % 360) as Look['turn'], crop: { x: 1 - y - h, y: x, w: h, h: w } }
}
export const mirrored = (look: Look): Look => ({ ...look, mirror: !look.mirror, tilt: look.tilt ? -look.tilt : 0, crop: { ...look.crop, x: 1 - look.crop.x - look.crop.w } })

export const LINE = 1.24
export function measure(context: CanvasRenderingContext2D, words: Pick<Words, 'text' | 'size' | 'bold'>): Size {
  context.font = `${words.bold ? 700 : 500} ${words.size}px "Wix Madefor Display Variable", sans-serif`
  const lines = words.text.split('\n')
  return { w: Math.max(...lines.map((l) => context.measureText(l || ' ').width)), h: lines.length * words.size * LINE }
}

function paintMark(context: CanvasRenderingContext2D, mark: Mark) {
  context.save()
  if (mark.kind === 'pen') {
    context.lineCap = context.lineJoin = 'round'
    context.strokeStyle = mark.color
    context.lineWidth = mark.width
    context.globalAlpha = mark.clear ? 0.42 : 1
    const p = mark.points
    context.beginPath()
    context.moveTo(p[0]!, p[1]!)
    if (p.length === 2) context.lineTo(p[0]! + 0.01, p[1]!)
    // Curves through the middle of each pair of points look drawn by hand instead of measured.
    for (let i = 2; i < p.length - 2; i += 2) context.quadraticCurveTo(p[i]!, p[i + 1]!, (p[i]! + p[i + 2]!) / 2, (p[i + 1]! + p[i + 3]!) / 2)
    if (p.length > 2) context.lineTo(p.at(-2)!, p.at(-1)!)
    context.stroke()
  } else {
    context.transform(mark.m[0], mark.m[1], mark.m[2], mark.m[3], mark.x, mark.y)
    const { w, h } = measure(context, mark)
    if (mark.back) {
      context.fillStyle = mark.back
      context.fillRect(-mark.size * 0.35, -mark.size * 0.16, w + mark.size * 0.7, h + mark.size * 0.32)
    }
    context.fillStyle = mark.color
    context.textBaseline = 'middle'
    mark.text.split('\n').forEach((line, i) => context.fillText(line, 0, (i + 0.53) * mark.size * LINE))
  }
  context.restore()
}

/** Light and color, worked out per pixel so that every browser gives the same picture. */
function adjust(context: CanvasRenderingContext2D, w: number, h: number, look: Look) {
  if (!look.light && !look.contrast && !look.color && !look.warmth && !look.fade) return
  const curve = (warm: number) => {
    const out = new Uint8ClampedArray(256)
    const contrast = look.contrast >= 0 ? 1 + (look.contrast / 100) * 1.3 : 1 + (look.contrast / 100) * 0.75
    const gamma = 2 ** (-look.light / 62)
    const floor = (look.fade / 100) * 58
    for (let i = 0; i < 256; i++) {
      let v = 255 * (i / 255) ** gamma
      v = (v - 127.5) * contrast + 127.5
      v *= 1 + (warm * look.warmth) / 100
      out[i] = floor + Math.min(255, Math.max(0, v)) * (1 - floor / 255)
    }
    return out
  }
  const [red, green, blue] = [curve(0.2), curve(0.02), curve(-0.24)]
  const saturation = look.color >= 0 ? 1 + (look.color / 100) * 1.1 : 1 + look.color / 100
  // In strips, so that a very large photo does not need twice its memory at once.
  const strip = Math.max(1, Math.floor(4_000_000 / w))
  for (let top = 0; top < h; top += strip) {
    const image = context.getImageData(0, top, w, Math.min(strip, h - top))
    const d = image.data
    for (let i = 0; i < d.length; i += 4) {
      let r = red[d[i]!]!, g = green[d[i + 1]!]!, b = blue[d[i + 2]!]!
      if (saturation !== 1) {
        const grey = 0.2126 * r + 0.7152 * g + 0.0722 * b
        r = grey + (r - grey) * saturation
        g = grey + (g - grey) * saturation
        b = grey + (b - grey) * saturation
      }
      d[i] = r
      d[i + 1] = g
      d[i + 2] = b
    }
    context.putImageData(image, 0, top)
  }
}

/** While a line is being drawn, only that line is painted, on top of a picture of everything else. */
export function paintLive(canvas: HTMLCanvasElement, under: CanvasImageSource, image: Size, look: Look, mark: Mark) {
  const context = canvas.getContext('2d')!
  const frame = frameOf(image, look)
  const scale = canvas.width / (frame.w * look.crop.w)
  context.drawImage(under, 0, 0)
  context.setTransform(scale, 0, 0, scale, -look.crop.x * frame.w * scale, -look.crop.y * frame.h * scale)
  context.transform(...matrixOf(image, look))
  paintMark(context, mark)
  context.resetTransform()
}

export type Grip = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const SMALLEST = 0.04
const within = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))
/** A crop box after dragging one of its edges, corners or the whole of it. `ratio` is width to height, in parts of the frame. */
export function dragBox(from: Box, grip: Grip, dx: number, dy: number, ratio: number | null): Box {
  if (grip === 'move') return { ...from, x: within(from.x + dx, 0, 1 - from.w), y: within(from.y + dy, 0, 1 - from.h) }
  const left = grip.includes('w'), right = grip.includes('e'), top = grip.includes('n'), bottom = grip.includes('s')
  let x1 = from.x, y1 = from.y, x2 = from.x + from.w, y2 = from.y + from.h
  if (left) x1 = within(x1 + dx, 0, x2 - SMALLEST)
  if (right) x2 = within(x2 + dx, x1 + SMALLEST, 1)
  if (top) y1 = within(y1 + dy, 0, y2 - SMALLEST)
  if (bottom) y2 = within(y2 + dy, y1 + SMALLEST, 1)
  if (!ratio) return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
  // The opposite corner, or the middle of the opposite side, stays where it is.
  const sideways = left || right
  let w = sideways ? x2 - x1 : (y2 - y1) * ratio
  const cx = from.x + from.w / 2, cy = from.y + from.h / 2
  const roomW = left ? from.x + from.w : right ? 1 - from.x : 2 * Math.min(cx, 1 - cx)
  const roomH = top ? from.y + from.h : bottom ? 1 - from.y : 2 * Math.min(cy, 1 - cy)
  w = Math.max(SMALLEST, Math.min(w, roomW, roomH * ratio))
  const h = w / ratio
  return { x: left ? from.x + from.w - w : right ? from.x : cx - w / 2, y: top ? from.y + from.h - h : bottom ? from.y : cy - h / 2, w, h }
}
/** The largest box of a given shape around the middle of the old one. */
export function fitBox(old: Box, ratio: number): Box {
  const w = Math.min(1, ratio, Math.max(old.w, old.h * ratio))
  const h = w / ratio
  return { x: within(old.x + old.w / 2 - w / 2, 0, 1 - w), y: within(old.y + old.h / 2 - h / 2, 0, 1 - h), w, h }
}

/** Paints the edited picture into a canvas of the given width. `whole` ignores the crop, for the cropping tool. */
export function paint(canvas: HTMLCanvasElement, source: CanvasImageSource, image: Size, look: Look, width: number, options: { whole?: boolean; back?: string } = {}) {
  const crop = options.whole ? WHOLE : look.crop
  const frame = frameOf(image, look)
  const scale = width / (frame.w * crop.w)
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(frame.h * crop.h * scale))
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  context.imageSmoothingQuality = 'high'
  if (options.back) {
    context.fillStyle = options.back
    context.fillRect(0, 0, canvas.width, canvas.height)
  }
  const place = () => {
    context.setTransform(scale, 0, 0, scale, -crop.x * frame.w * scale, -crop.y * frame.h * scale)
    context.transform(...matrixOf(image, look))
  }
  place()
  context.drawImage(source, 0, 0, image.w, image.h)
  context.resetTransform()
  adjust(context, canvas.width, canvas.height, look)
  place()
  for (const mark of look.marks) paintMark(context, mark)
  context.resetTransform()
}
