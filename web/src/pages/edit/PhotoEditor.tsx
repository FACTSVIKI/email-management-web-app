import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { ArrowClockwiseIcon, CropIcon, FlipHorizontalIcon, FrameCornersIcon, PencilSimpleIcon, SlidersHorizontalIcon, TextTIcon, TrashIcon, type Icon } from '@phosphor-icons/react'
import { canvasBlob, loadImage } from '@/lib/files'
import { baseName, extensionOf } from '@/lib/format'
import { AreaField, Button, Loading, Problem, Slider, SwitchRow, TextField } from '@/ui'
import type { EditorProps } from './Edit'
import { Frame, useHistory, type Saved } from './Frame'
import { apply, dragBox, FILTERS, fitBox, frameOf, invert, LINE, matrixOf, measure, mirrored, paint, paintLive, PLAIN, resultOf, scaleOf, turned, upright, WHOLE, type Grip, type Look, type Pen, type Size, type Words } from './photo'

type Tool = 'crop' | 'adjust' | 'draw' | 'text' | 'size'
const TOOLS: { key: Tool; label: string; Mark: Icon }[] = [
  { key: 'crop', label: 'Crop', Mark: CropIcon }, { key: 'adjust', label: 'Adjust', Mark: SlidersHorizontalIcon }, { key: 'draw', label: 'Draw', Mark: PencilSimpleIcon }, { key: 'text', label: 'Text', Mark: TextTIcon }, { key: 'size', label: 'Size', Mark: FrameCornersIcon },
]
const RATIOS = [{ label: 'Free', ratio: 0 }, { label: 'As it was', ratio: -1 }, { label: 'Square', ratio: 1 }, { label: '4 : 3', ratio: 4 / 3 }, { label: '3 : 2', ratio: 3 / 2 }, { label: '16 : 9', ratio: 16 / 9 }, { label: '3 : 4', ratio: 3 / 4 }, { label: '2 : 3', ratio: 2 / 3 }, { label: '9 : 16', ratio: 9 / 16 }]
export const INKS = ['#ffffff', '#000000', '#ff5d4d', '#ffb224', '#ffe04b', '#15b79a', '#2b9bff', '#7c5cff']
const GRIPS: Grip[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const FONT = '500 20px "Wix Madefor Display Variable"'

let webp: boolean | undefined
const canWebp = () => (webp ??= document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp'))

/** Which format the picture is saved in. Formats a browser can't write become a copy in one it can. */
function formatOf(name: string): { type: string; copy: string | null } {
  const extension = extensionOf(name)
  if (['jpg', 'jpeg', 'jfif'].includes(extension)) return { type: 'image/jpeg', copy: null }
  if (extension === 'png') return { type: 'image/png', copy: null }
  if (extension === 'webp' && canWebp()) return { type: 'image/webp', copy: null }
  return ['gif', 'webp', 'ico'].includes(extension) ? { type: 'image/png', copy: `${baseName(name)}.png` } : { type: 'image/jpeg', copy: `${baseName(name)}.jpg` }
}

export default function PhotoEditor({ file, url, leave }: EditorProps) {
  const [image, setImage] = useState<{ full: HTMLImageElement; small: HTMLCanvasElement; size: Size } | null>(null)
  const [failed, setFailed] = useState(false)
  const history = useHistory<Look>(PLAIN)
  const look = history.now
  const [tool, setTool] = useState<Tool>('crop')
  const [ratio, setRatio] = useState(0)
  const [pen, setPen] = useState({ color: INKS[2]!, width: 1, clear: false })
  const [selected, setSelected] = useState<number | null>(null)
  const format = formatOf(file.name)

  useEffect(() => {
    void document.fonts.load(FONT)
    loadImage(url).then((full) => {
      const size = { w: full.naturalWidth, h: full.naturalHeight }
      if (!size.w) return setFailed(true)
      // The preview works on a smaller picture, which keeps the sliders smooth. Saving uses every pixel.
      const small = document.createElement('canvas')
      const scale = Math.min(1, 1800 / Math.max(size.w, size.h))
      small.width = Math.max(1, Math.round(size.w * scale))
      small.height = Math.max(1, Math.round(size.h * scale))
      const context = small.getContext('2d')!
      context.imageSmoothingQuality = 'high'
      context.drawImage(full, 0, 0, small.width, small.height)
      setImage({ full, small, size })
    }, () => setFailed(true))
  }, [url])

  const make = async (): Promise<Saved> => {
    const size = resultOf(image!.size, look)
    const canvas = document.createElement('canvas')
    paint(canvas, image!.full, image!.size, look, look.width ?? size.w, { back: format.type === 'image/jpeg' ? '#ffffff' : undefined })
    return { blob: await canvasBlob(canvas, format.type, 0.93), name: format.copy ?? undefined }
  }
  const set = (values: Partial<Look>, label: string | null = null) => history.push({ ...look, ...values }, label)
  const words = look.marks.find((m): m is Words => m.kind === 'text' && m.id === selected)
  const setWords = (values: Partial<Words>, label: string | null = null) => set({ marks: look.marks.map((m) => (m === words ? { ...m, ...values } : m)) }, label && `${label}${selected}`)
  const removeWords = () => { set({ marks: look.marks.filter((m) => m !== words) }); setSelected(null) }

  if (failed)
    return <Frame file={file} leave={leave} version={0} make={() => Promise.reject(new Error('This picture can’t be opened.'))}><div className="splash"><Problem title="This browser can’t open this picture" error={new Error('Photos from iPhones in HEIC format open in Safari. Elsewhere, save them as JPEG first.')} /></div></Frame>
  if (!image) return <Loading />
  const frame = frameOf(image.size, look)
  const result = resultOf(image.size, look)

  const addWords = () => {
    const m = matrixOf(image.size, look)
    const size = Math.max(10, (result.w * 0.075) / scaleOf(m))
    const text = 'Your text'
    const box = measure(document.createElement('canvas').getContext('2d')!, { text, size, bold: true })
    const s = scaleOf(m)
    const [x, y] = apply(invert(m), (look.crop.x + look.crop.w / 2) * frame.w - (box.w * s) / 2, (look.crop.y + look.crop.h / 2) * frame.h - (box.h * s) / 2)
    const id = Date.now()
    set({ marks: [...look.marks, { kind: 'text', id, text, size, bold: true, color: '#ffffff', back: '', x, y, m: upright(m) }] })
    setSelected(id)
  }
  /** Text grows from its middle, and what is typed gets smaller before it runs off the picture. */
  const reshape = (old: Words, values: Partial<Words>, fit = true): Partial<Words> => {
    const context = document.createElement('canvas').getContext('2d')!
    const next = { ...old, ...values }
    const before = measure(context, old)
    let after = measure(context, next)
    const most = (result.w * 0.94) / scaleOf(matrixOf(image.size, look))
    if (fit && after.w > most) {
      next.size *= most / after.w
      after = measure(context, next)
    }
    const dx = (before.w - after.w) / 2, dy = fit ? 0 : (before.h - after.h) / 2
    return { ...values, size: next.size, x: old.x + old.m[0] * dx + old.m[2] * dy, y: old.y + old.m[1] * dx + old.m[3] * dy }
  }
  const width = look.width ?? result.w
  return (
    <Frame file={file} leave={leave} version={look} make={make} undo={history} copyOnly={format.copy ? `Saved as ${extensionOf(format.copy).toUpperCase()}, because ${extensionOf(file.name).toUpperCase()} can’t be written here` : undefined}>
      <div className="editor-main">
        <Stage
          image={image} look={look} tool={tool} pen={pen} selected={words ?? null} select={setSelected} ratio={ratio === -1 ? frame.w / frame.h : ratio}
          crop={(crop) => set({ crop, width: null }, 'crop')} settle={history.settle} stroke={(mark) => set({ marks: [...look.marks, mark] })} moveWords={(v, label) => setWords(v, label)} removeWords={removeWords}
        />
        <aside className="editor-side">
          <div className="tool-tabs" role="tablist" aria-label="Tools">
            {TOOLS.map(({ key, label, Mark }) => <button key={key} type="button" role="tab" aria-selected={tool === key} onClick={() => { setTool(key); setSelected(null) }}><Mark size={21} weight={tool === key ? 'fill' : 'regular'} /><span>{label}</span></button>)}
          </div>
          <div className="editor-options scroll">
            {tool === 'crop' && (
              <>
                <div className="row wrap">
                  <Button size="s" icon={<ArrowClockwiseIcon size={17} />} onClick={() => history.push({ ...turned(look), width: null })}>Turn</Button>
                  <Button size="s" icon={<FlipHorizontalIcon size={17} />} onClick={() => history.push(mirrored(look))}>Mirror</Button>
                </div>
                <Slider label="Straighten" min={-30} max={30} step={0.5} value={look.tilt} show={(v) => `${v}°`} onChange={(tilt) => set({ tilt }, 'tilt')} onDone={history.settle} />
                <div className="field">
                  <span className="label">Shape</span>
                  <div className="row wrap" style={{ gap: 6 }}>
                    {RATIOS.map((r) => (
                      <button
                        key={r.label} type="button" className="chip" aria-pressed={ratio === r.ratio}
                        onClick={() => {
                          setRatio(r.ratio)
                          if (r.ratio) set({ crop: fitBox(look.crop, ((r.ratio === -1 ? frame.w / frame.h : r.ratio) * frame.h) / frame.w), width: null })
                        }}
                      >{r.label}</button>
                    ))}
                  </div>
                </div>
                {JSON.stringify(look.crop) !== JSON.stringify(WHOLE) && <Button size="s" kind="quiet" onClick={() => { setRatio(0); set({ crop: WHOLE, width: null }) }}>Show the whole picture</Button>}
              </>
            )}
            {tool === 'adjust' && (
              <>
                <Filters image={image} look={look} choose={(values) => set(values)} />
                {([['light', 'Light'], ['contrast', 'Contrast'], ['color', 'Color'], ['warmth', 'Warmth']] as const).map(([key, label]) => <Slider key={key} label={label} value={look[key]} onChange={(v) => set({ [key]: v }, key)} onDone={history.settle} />)}
                <Slider label="Fade" min={0} value={look.fade} onChange={(fade) => set({ fade }, 'fade')} onDone={history.settle} />
              </>
            )}
            {tool === 'draw' && (
              <>
                <p className="dim">Draw on the picture with the mouse, a pen or your finger.</p>
                <Inks label="Color" value={pen.color} onChange={(color) => setPen({ ...pen, color })} />
                <Slider label="Thickness" min={0.2} max={6} step={0.1} value={pen.width} show={(v) => `${v.toFixed(1)}%`} onChange={(w) => setPen({ ...pen, width: w })} />
                <SwitchRow title="See-through, like a highlighter" checked={pen.clear} onChange={(clear) => setPen({ ...pen, clear, width: clear ? Math.max(3, pen.width) : pen.width })} />
                {look.marks.some((m) => m.kind === 'pen') && <Button size="s" kind="quiet" onClick={() => set({ marks: look.marks.filter((m) => m.kind !== 'pen') })}>Remove all drawings</Button>}
              </>
            )}
            {tool === 'text' && (
              <>
                <Button icon={<TextTIcon size={18} />} onClick={addWords}>Add text</Button>
                {words ? (
                  <>
                    <AreaField label="Text" rows={2} value={words.text} onChange={(text) => setWords(reshape(words, { text }), 'text')} onBlur={history.settle} autoFocus onFocus={(e) => e.target.value === 'Your text' && e.target.select()} />
                    <Inks label="Color" value={words.color} onChange={(color) => setWords({ color })} />
                    <Inks label="Behind it" value={words.back} none onChange={(back) => setWords({ back })} />
                    <Slider label="Size" min={1} max={40} step={0.5} value={Math.round(((words.size * scaleOf(matrixOf(image.size, look))) / result.w) * 200) / 2} show={(v) => `${v}%`} onChange={(v) => setWords(reshape(words, { size: (v / 100) * (result.w / scaleOf(matrixOf(image.size, look))) }, false), 'size')} onDone={history.settle} />
                    <SwitchRow title="Bold" checked={words.bold} onChange={(bold) => setWords(reshape(words, { bold }))} />
                    <Button size="s" kind="quiet" icon={<TrashIcon size={17} />} onClick={removeWords}>Remove text</Button>
                  </>
                ) : (
                  <p className="dim">{look.marks.some((m) => m.kind === 'text') ? 'Click a text on the picture to change or move it.' : 'Add a title, a date or a note. You can move it anywhere.'}</p>
                )}
              </>
            )}
            {tool === 'size' && (
              <>
                <p className="dim">{result.w === width ? `The picture is ${result.w} × ${result.h} pixels.` : `Saved at ${width} × ${Math.round((width * result.h) / result.w)} instead of ${result.w} × ${result.h} pixels.`} Smaller pictures are easier to email.</p>
                <div className="row wrap" style={{ gap: 6 }}>
                  {[[0, 'Every pixel'], [2400, 'Large'], [1600, 'For email'], [800, 'Small']].filter(([w]) => !w || Number(w) < result.w).map(([w, label]) => <button key={label} type="button" className="chip" aria-pressed={(look.width ?? 0) === w} onClick={() => set({ width: Number(w) || null })}>{label}</button>)}
                </div>
                <Exact key={`${result.w}x${result.h}x${width}`} width={width} result={result} onChange={(w) => set({ width: w === result.w ? null : w })} />
              </>
            )}
          </div>
        </aside>
      </div>
    </Frame>
  )
}

function Exact({ width, result, onChange }: { width: number; result: Size; onChange: (width: number) => void }) {
  const [w, setW] = useState(String(width))
  const [h, setH] = useState(String(Math.max(1, Math.round((width * result.h) / result.w))))
  const ratio = result.w / result.h
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 5)
  const done = () => {
    const value = Math.min(12_000, Math.max(16, Number(w) || width))
    if (value !== width) onChange(value)
    else setW(String(width))
  }
  return (
    <form className="form-2" onSubmit={(e) => { e.preventDefault(); done() }}>
      <TextField label="Width" inputMode="numeric" value={w} onChange={(v) => { setW(digits(v)); setH(String(Math.round(Number(digits(v)) / ratio) || '')) }} onBlur={done} />
      <TextField label="Height" inputMode="numeric" value={h} onChange={(v) => { setH(digits(v)); setW(String(Math.round(Number(digits(v)) * ratio) || '')) }} onBlur={done} />
      <button type="submit" hidden />
    </form>
  )
}

export function Inks({ label, value, onChange, none }: { label: string; value: string; onChange: (color: string) => void; none?: boolean }) {
  return (
    <div className="field">
      <span className="label">{label}</span>
      <div className="row wrap" style={{ gap: 7 }} role="radiogroup" aria-label={label}>
        {none && <button type="button" role="radio" aria-checked={!value} aria-label="Nothing" className="swatch" data-none="true" onClick={() => onChange('')} />}
        {INKS.map((c) => <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={c} className="swatch" style={{ background: c }} onClick={() => onChange(c)} />)}
        <label className="swatch swatch-own" aria-label="Another color" data-tip="Another color" data-on={Boolean(value) && !INKS.includes(value)}><input type="color" value={value || '#888888'} onChange={(e) => onChange(e.target.value)} /></label>
      </div>
    </div>
  )
}

/** One small picture for each look. */
function Filters({ image, look, choose }: { image: { small: HTMLCanvasElement; size: Size }; look: Look; choose: (values: (typeof FILTERS)[number]['values']) => void }) {
  const base = useMemo(() => ({ ...look, marks: [], width: null }), [look.turn, look.mirror, look.crop, look.tilt])
  const same = (v: (typeof FILTERS)[number]['values']) => (Object.keys(v) as (keyof typeof v)[]).every((k) => v[k] === look[k])
  return (
    <div className="filters" role="radiogroup" aria-label="Looks">
      {FILTERS.map((f) => (
        <button key={f.name} type="button" role="radio" aria-checked={same(f.values)} onClick={() => choose(f.values)}>
          <Sample image={image} look={{ ...base, ...f.values }} />
          <span>{f.name}</span>
        </button>
      ))}
    </div>
  )
}
function Sample({ image, look }: { image: { small: HTMLCanvasElement; size: Size }; look: Look }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => paint(canvas.current!, image.small, image.size, look, 150), [image, look])
  return <canvas ref={canvas} aria-hidden />
}

interface StageProps {
  image: { small: HTMLCanvasElement; size: Size }
  look: Look
  tool: Tool
  pen: { color: string; width: number; clear: boolean }
  ratio: number
  selected: Words | null
  select: (id: number | null) => void
  crop: (box: Look['crop']) => void
  settle: () => void
  stroke: (mark: Pen) => void
  moveWords: (values: Partial<Words>, label: string) => void
  removeWords: () => void
}

function Stage({ image, look, tool, pen, ratio, selected, select, crop, settle, stroke, moveWords, removeWords }: StageProps) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [room, setRoom] = useState<Size>({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setRoom({ w: entry!.contentRect.width, h: entry!.contentRect.height }))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const whole = tool === 'crop'
  const frame = frameOf(image.size, look)
  const shape = whole ? frame : { w: frame.w * look.crop.w, h: frame.h * look.crop.h }
  const fit = Math.min(room.w / shape.w, room.h / shape.h, 4) || 0
  const view = { w: Math.round(shape.w * fit), h: Math.round(shape.h * fit) }
  // Changing only the crop box does not change the picture behind it.
  const shown = whole ? { ...look, crop: WHOLE } : look
  const pixels = Math.min(1800, view.w * Math.min(2, devicePixelRatio || 1))
  const key = JSON.stringify({ ...shown, width: 0 })
  useEffect(() => {
    if (!view.w) return
    const id = requestAnimationFrame(() => paint(canvas.current!, image.small, image.size, shown, pixels, { whole }))
    return () => cancelAnimationFrame(id)
  }, [key, image, pixels, whole])

  /* From the screen to the original picture and back. */
  const matrix = matrixOf(image.size, look)
  const offset = whole ? { x: 0, y: 0 } : { x: look.crop.x * frame.w, y: look.crop.y * frame.h }
  const toImage = (e: { clientX: number; clientY: number }): [number, number] => {
    const at = canvas.current!.getBoundingClientRect()
    return apply(invert(matrix), ((e.clientX - at.left) / at.width) * shape.w + offset.x, ((e.clientY - at.top) / at.height) * shape.h + offset.y)
  }
  const onScreen = (w: Words) => {
    const [x, y] = apply(matrix, w.x, w.y)
    const [a, b, c, d] = matrix
    const l = [a * w.m[0] + c * w.m[1], b * w.m[0] + d * w.m[1], a * w.m[2] + c * w.m[3], b * w.m[2] + d * w.m[3]].map((v) => v * fit)
    return `matrix(${l.join(',')},${(x - offset.x) * fit},${(y - offset.y) * fit})`
  }

  const live = useRef<{ mark: Pen; under: HTMLCanvasElement } | null>(null)
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return
    if (tool === 'text') return select(null)
    if (tool !== 'draw') return
    e.currentTarget.setPointerCapture(e.pointerId)
    const under = document.createElement('canvas')
    under.width = canvas.current!.width
    under.height = canvas.current!.height
    under.getContext('2d')!.drawImage(canvas.current!, 0, 0)
    live.current = { under, mark: { kind: 'pen', color: pen.color, clear: pen.clear, width: ((pen.width / 100) * shape.w) / scaleOf(matrix), points: toImage(e) } }
    paintLive(canvas.current!, under, image.size, look, live.current.mark)
  }
  const move = (e: PointerEvent) => {
    if (!live.current) return
    const steps = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const step of steps.length ? steps : [e]) live.current.mark.points.push(...toImage(step))
    paintLive(canvas.current!, live.current.under, image.size, look, live.current.mark)
  }
  const up = () => {
    if (!live.current) return
    stroke(live.current.mark)
    live.current = null
  }
  return (
    <div className="editor-stage" onPointerDown={(e) => e.target === e.currentTarget && select(null)}>
      <div ref={box} className="editor-room">
        <div className="photo" style={{ width: view.w, height: view.h, cursor: tool === 'draw' ? 'crosshair' : undefined, touchAction: tool === 'draw' ? 'none' : undefined }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <canvas ref={canvas} role="img" aria-label="Your picture" />
          {whole && <CropBox crop={look.crop} view={view} ratio={ratio ? (ratio * frame.h) / frame.w : null} onChange={crop} onDone={settle} />}
          {tool === 'text' && look.marks.map((m) => m.kind === 'text' && <TextBox key={m.id} words={m} on={m === selected} transform={onScreen(m)} scale={fit * scaleOf(matrix)} toImage={toImage} select={() => select(m.id)} move={moveWords} done={settle} remove={removeWords} />)}
        </div>
      </div>
    </div>
  )
}

function CropBox({ crop, view, ratio, onChange, onDone }: { crop: Look['crop']; view: Size; ratio: number | null; onChange: (box: Look['crop']) => void; onDone: () => void }) {
  const from = useRef<{ x: number; y: number; crop: Look['crop']; grip: Grip } | null>(null)
  const start = (grip: Grip) => (e: PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    from.current = { x: e.clientX, y: e.clientY, crop, grip }
  }
  const move = (e: PointerEvent) => from.current && onChange(dragBox(from.current.crop, from.current.grip, (e.clientX - from.current.x) / view.w, (e.clientY - from.current.y) / view.h, ratio))
  const end = () => { from.current = null; onDone() }
  const keys = (grip: Grip) => (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.05 : 0.01
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
    if (!by) return
    e.preventDefault()
    e.stopPropagation()
    onChange(dragBox(crop, grip, by[0]!, by[1]!, ratio))
  }
  const events = (grip: Grip) => ({ onPointerDown: start(grip), onPointerMove: move, onPointerUp: end, onPointerCancel: end, onKeyDown: keys(grip), onKeyUp: onDone })
  const names: Record<Grip, string> = { move: 'Move the crop', n: 'Top edge', s: 'Bottom edge', e: 'Right edge', w: 'Left edge', ne: 'Top right corner', nw: 'Top left corner', se: 'Bottom right corner', sw: 'Bottom left corner' }
  return (
    <div className="crop" style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}>
      <button type="button" className="crop-move" aria-label={names.move} {...events('move')} />
      {GRIPS.map((g) => <button key={g} type="button" className="crop-grip" data-grip={g} aria-label={names[g]} {...events(g)} />)}
    </div>
  )
}

function TextBox({ words, on, transform, scale, toImage, select, move, done, remove }: { words: Words; on: boolean; transform: string; scale: number; toImage: (e: { clientX: number; clientY: number }) => [number, number]; select: () => void; move: (values: Partial<Words>, label: string) => void; done: () => void; remove: () => void }) {
  const from = useRef<{ x: number; y: number; words: Words; size: boolean } | null>(null)
  const box = measure(document.createElement('canvas').getContext('2d')!, words)
  const start = (size: boolean) => (e: PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    select()
    const [x, y] = toImage(e)
    from.current = { x, y, words, size }
  }
  const drag = (e: PointerEvent) => {
    const f = from.current
    if (!f) return
    const [x, y] = toImage(e)
    if (!f.size) return move({ x: f.words.x + x - f.x, y: f.words.y + y - f.y }, 'move')
    const reach = (px: number, py: number) => Math.hypot(px - f.words.x, py - f.words.y)
    move({ size: Math.max(6, f.words.size * (reach(x, y) / (reach(f.x, f.y) || 1))) }, 'resize')
  }
  const end = () => { from.current = null; done() }
  return (
    <div
      className="text-box" data-on={on} role="button" tabIndex={0} aria-label={`Text: ${words.text}`} style={{ width: box.w, height: words.text.split('\n').length * words.size * LINE, transform, '--k': 1 / scale } as CSSProperties}
      onPointerDown={start(false)} onPointerMove={drag} onPointerUp={end} onPointerCancel={end} onFocus={select} onKeyUp={done}
      onKeyDown={(e) => {
        const step = (e.shiftKey ? 20 : 4) / scale
        const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
        if (by) { e.preventDefault(); move({ x: words.x + words.m[0] * by[0]! + words.m[2] * by[1]!, y: words.y + words.m[1] * by[0]! + words.m[3] * by[1]! }, 'move') }
        if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove() }
      }}
    >
      {on && <span className="text-grip" aria-hidden onPointerDown={start(true)} onPointerMove={drag} onPointerUp={end} onPointerCancel={end} />}
    </div>
  )
}
