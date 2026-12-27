import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { ArrowClockwiseIcon, CursorIcon, EraserIcon, FilePlusIcon, HighlighterIcon, ImageIcon, PencilSimpleIcon, SignatureIcon, SquaresFourIcon, TextTIcon, TrashIcon, XIcon, type Icon } from '@phosphor-icons/react'
import { loadImage, pickFiles, shrinkPicture } from '@/lib/files'
import { useNearby, usePhone } from '@/lib/hooks'
import { drawPage, openPdf } from '@/lib/pdf'
import { contentUrl } from '@/lib/storage'
import { askFor, Button, IconButton, Loading, Modal, openMenu, Problem, Segments, Slider, SwitchRow, toast, toastError } from '@/ui'
import { Sortable } from '@/ui/Sortable'
import { pickStored } from '@/parts/PlacePicker'
import type { EditorProps } from './Edit'
import { Frame, useHistory } from './Frame'
import { along, blankPdf, buildPdf, canChange, FACES, LINE, pageMatrix, picturesToPdf, textSize, toPage, viewSize, type BoxMark, type Face, type PageRef, type PdfMark, type PenMark, type PictureMark, type Source, type TextMark, type Turn } from './pdf-marks'
import { Inks } from './PhotoEditor'

type Tool = 'pick' | 'text' | 'pen' | 'mark' | 'cover'
const TOOLS: { key: Tool; label: string; Mark: Icon }[] = [
  { key: 'pick', label: 'Select', Mark: CursorIcon }, { key: 'text', label: 'Text', Mark: TextTIcon }, { key: 'pen', label: 'Draw', Mark: PencilSimpleIcon }, { key: 'mark', label: 'Highlight', Mark: HighlighterIcon }, { key: 'cover', label: 'Cover', Mark: EraserIcon },
]
const THUMB = 104
/** A turned page keeps the height it had, or the buttons beside it would move away under the mouse. */
const thumbHeight = (p: PageRef) => (THUMB * p.h) / p.w
let serial = 1
const newId = () => Date.now() * 100 + (serial++ % 100)

export default function PdfEditor({ file, url, leave }: EditorProps) {
  const [start, setStart] = useState<PageRef[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const sources = useRef<Source[]>([])
  useEffect(() => {
    let gone = false
    void (async () => {
      const response = await fetch(url)
      if (!response.ok) throw new Error('This file could not be opened. Try again.')
      const bytes = new Uint8Array(await response.arrayBuffer())
      const doc = await openPdf(bytes, (again) => askFor({ title: 'This PDF needs a password', action: 'Open', input: { label: again ? 'That was not right. Try again.' : 'Password' } }))
      if (!(await canChange(bytes))) throw new Error('Its author protected it against changes. You can still view, download and email it.')
      sources.current = [{ bytes, doc }]
      const pages = await readPages(sources.current, 0)
      if (!gone) setStart(pages)
    })().catch((e) => !gone && setError(e))
    return () => { gone = true }
  }, [url])
  if (error) return <Frame file={file} leave={leave} version={0} make={() => Promise.reject(error)}><div className="splash"><Problem title="This PDF can’t be edited" error={error} /></div></Frame>
  if (!start) return <Loading />
  return <Editor file={file} url={url} leave={leave} start={start} sources={sources.current} />
}

async function readPages(sources: Source[], n: number): Promise<PageRef[]> {
  const { doc } = sources[n]!
  const out: PageRef[] = []
  for (let i = 0; i < doc.numPages; i++) {
    const view = (await doc.getPage(i + 1)).getViewport({ scale: 1 })
    out.push({ id: `${n}-${i}-${newId()}`, source: n, index: i, turn: 0, w: view.width, h: view.height, marks: [] })
  }
  return out
}

function Editor({ file, leave, start, sources }: EditorProps & { start: PageRef[]; sources: Source[] }) {
  const phone = usePhone()
  const history = useHistory<PageRef[]>(start)
  const pages = history.now
  const [tool, setTool] = useState<Tool>('pick')
  const [picked, setPicked] = useState<number | null>(null)
  const [writing, setWriting] = useState<TextMark | null>(null)
  const [style, setStyle] = useState({ text: '#000000', size: 14, face: 'sans' as Face, bold: false, pen: '#2b9bff', width: 2, mark: '#ffe04b', cover: '#ffffff' })
  const [signing, setSigning] = useState(false)
  const [strip, setStrip] = useState(false)
  const [working, setWorking] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setRoom(entry!.contentRect.width))
    watch.observe(stage.current!)
    return () => watch.disconnect()
  }, [])
  const here = pages.find((p) => p.marks.some((m) => m.id === picked))
  const mark = here?.marks.find((m) => m.id === picked) ?? null
  const setPage = (id: string, change: (page: PageRef) => PageRef, label: string | null = null) => history.push(pages.map((p) => (p.id === id ? change(p) : p)), label)
  const setMark = (values: Partial<PdfMark>, label: string | null = null) => here && setPage(here.id, (p) => ({ ...p, marks: p.marks.map((m) => (m.id === picked ? ({ ...m, ...values } as PdfMark) : m)) }), label && `${label}${picked}`)
  const removeMark = () => { if (here) setPage(here.id, (p) => ({ ...p, marks: p.marks.filter((m) => m.id !== picked) })); setPicked(null) }
  const add = (page: PageRef, m: PdfMark) => setPage(page.id, (p) => ({ ...p, marks: [...p.marks, m] }))
  const choose = (next: Tool) => { setTool(next); setPicked(null) }

  /** The page nearest to the middle of the screen, where new things are placed. */
  const current = () => {
    const box = stage.current!.getBoundingClientRect()
    const all = [...stage.current!.querySelectorAll<HTMLElement>('[data-page]')]
    const best = all.map((el) => ({ el, r: el.getBoundingClientRect() })).sort((a, b) => Math.abs((a.r.top + a.r.bottom) / 2 - (box.top + box.bottom) / 2) - Math.abs((b.r.top + b.r.bottom) / 2 - (box.top + box.bottom) / 2))[0]
    return { page: pages.find((p) => p.id === best?.el.dataset.page) ?? pages[0]!, middle: best ? Math.min(0.85, Math.max(0.15, ((box.top + box.bottom) / 2 - best.r.top) / best.r.height)) : 0.5 }
  }
  const placePicture = async (src: string, share: number) => {
    const image = await loadImage(src)
    const { page, middle } = current()
    const view = viewSize(page)
    const w = Math.min(view.w * share, image.naturalWidth)
    const h = (w * image.naturalHeight) / image.naturalWidth
    const [x, y] = toPage(page, 1, (view.w - w) / 2, Math.max(0, view.h * middle - h / 2))
    const id = newId()
    add(page, { kind: 'picture', id, x, y, w, h, turn: page.turn, src })
    setTool('pick')
    setPicked(id)
  }
  const insert = async (load: () => Promise<Uint8Array | null>) => {
    setWorking(true)
    try {
      const bytes = await load()
      if (bytes) {
        const doc = await openPdf(bytes)
        if (!(await canChange(bytes))) throw new Error('That PDF is protected, so its pages can’t be added.')
        sources.push({ bytes, doc })
        const added = await readPages(sources, sources.length - 1)
        history.push((now) => [...now, ...added])
        toast(`${added.length === 1 ? 'One page' : `${added.length} pages`} added at the end.`, { tone: 'good' })
        setTimeout(() => document.querySelector(`[data-page="${added[0]!.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80)
      }
    } catch (error) {
      toastError(error)
    }
    setWorking(false)
  }
  const fromFiles = (files: { blob: Blob; pdf: boolean }[]) => async () => {
    const pictures = files.filter((f) => !f.pdf)
    const pdf = files.find((f) => f.pdf)
    if (pdf) return new Uint8Array(await pdf.blob.arrayBuffer())
    return picturesToPdf(await Promise.all(pictures.map(async (f) => { const src = await shrinkPicture(f.blob, 2200); const image = await loadImage(src); return { src, w: image.naturalWidth, h: image.naturalHeight } })))
  }
  const addPages = (e: { currentTarget: HTMLElement }) =>
    openMenu(e.currentTarget, [
      { label: 'From this device', icon: <FilePlusIcon size={18} />, onSelect: () => void pickFiles({ accept: 'application/pdf,image/*', multiple: true }).then(async (files) => {
        const pictures = files.filter((f) => f.type !== 'application/pdf')
        for (const pdf of files.filter((f) => f.type === 'application/pdf')) await insert(fromFiles([{ blob: pdf, pdf: true }]))
        if (pictures.length) await insert(fromFiles(pictures.map((blob) => ({ blob, pdf: false }))))
      }) },
      { label: 'From Files', icon: <SquaresFourIcon size={18} />, onSelect: () => void pickStored({ title: 'Add pages from', action: 'Add', many: false, accept: (f) => f.mime === 'application/pdf' || f.mime.startsWith('image/') }).then(async (chosen) => {
        const f = chosen?.[0]
        if (f) await insert(fromFiles([{ blob: await (await fetch(contentUrl(f))).blob(), pdf: f.mime === 'application/pdf' }]))
      }).catch(toastError) },
      { label: 'Empty page', icon: <FilePlusIcon size={18} />, onSelect: () => void insert(blankPdf) },
    ], { label: 'Add pages' })

  const keepText = () => {
    if (!writing) return
    const m = { ...writing, text: writing.text.replace(/\s+$/, '') }
    setWriting(null)
    const page = pages.find((p) => p.marks.some((x) => x.id === m.id)) ?? pages.find((p) => p.id === writingPage.current)
    if (!page) return
    const old = page.marks.find((x) => x.id === m.id) as TextMark | undefined
    if (!m.text) return old && setPage(page.id, (p) => ({ ...p, marks: p.marks.filter((x) => x.id !== m.id) }))
    if (old && JSON.stringify(old) === JSON.stringify(m)) return
    setPage(page.id, (p) => ({ ...p, marks: old ? p.marks.map((x) => (x.id === m.id ? m : x)) : [...p.marks, m] }))
    setPicked(m.id)
  }
  const writingPage = useRef('')
  const make = async () => {
    const m = writing && writing.text.trim() ? { ...writing, text: writing.text.replace(/\s+$/, '') } : null
    const final = m ? pages.map((p) => (p.id === writingPage.current ? { ...p, marks: [...p.marks.filter((x) => x.id !== m.id), m] } : p)) : pages
    return { blob: await buildPdf(sources, final) }
  }

  const width = Math.max(200, Math.min(880, room - (phone ? 20 : 48)))
  const about = writing ?? mark
  const pageList = (
    <Sortable items={pages} idOf={(p) => p.id} label="Move page" onOrder={(next) => history.push(next)}>
      {(p, handle, i) => (
        <div className="pdf-thumb">
          {handle}
          <button type="button" aria-label={`Go to page ${i + 1}`} style={{ width: THUMB, height: thumbHeight(p) }} onClick={() => { setStrip(false); document.querySelector(`.pdf-sheets [data-page="${p.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>
            <Sheet page={p} source={sources[p.source]!} width={Math.min(THUMB, (thumbHeight(p) * viewSize(p).w) / viewSize(p).h)} />
          </button>
          <div className="col">
            <span className="faint small num" style={{ textAlign: 'center' }}>{i + 1}</span>
            <IconButton label={`Turn page ${i + 1}`} size="s" onClick={() => setPage(p.id, (x) => ({ ...x, turn: ((x.turn + 90) % 360) as Turn }))}><ArrowClockwiseIcon size={16} /></IconButton>
            <IconButton label={`Remove page ${i + 1}`} size="s" disabled={pages.length === 1} onClick={() => history.push(pages.filter((x) => x.id !== p.id))}><TrashIcon size={16} /></IconButton>
          </div>
        </div>
      )}
    </Sortable>
  )
  const options =
    tool === 'pen' ? <><Inks label="Color" value={style.pen} onChange={(pen) => setStyle({ ...style, pen })} /><Slider label="Thickness" min={0.5} max={14} step={0.5} value={style.width} show={(v) => `${v} pt`} onChange={(w) => setStyle({ ...style, width: w })} /></>
    : tool === 'mark' ? <><p className="dim">Drag across the lines you want to highlight.</p><Inks label="Color" value={style.mark} onChange={(c) => setStyle({ ...style, mark: c })} /></>
    : tool === 'cover' ? <><p className="dim">Drag a box over something to cover it. The text underneath stays in the file, so don’t use this for secrets.</p><Inks label="Color" value={style.cover} onChange={(c) => setStyle({ ...style, cover: c })} /></>
    : about?.kind === 'text' || tool === 'text' ? (
      (() => {
        const now = about?.kind === 'text' ? about : { color: style.text, size: style.size, face: style.face, bold: style.bold }
        const change = (v: Partial<TextMark>, label: string | null = null) => {
          setStyle((s) => ({ ...s, ...(v.color ? { text: v.color } : {}), ...(v.size ? { size: v.size } : {}), ...(v.face ? { face: v.face } : {}), ...(v.bold !== undefined ? { bold: v.bold } : {}) }))
          if (writing) setWriting({ ...writing, ...v })
          else if (about) setMark(v, label)
        }
        return (
          <>
            {!about && <p className="dim">Click where the text should go.</p>}
            <Inks label="Color" value={now.color} onChange={(color) => change({ color })} />
            <Slider label="Size" min={6} max={72} value={Math.round(now.size)} show={(v) => `${v} pt`} onChange={(v) => change({ size: v }, 'size')} onDone={history.settle} />
            <div className="field"><span className="label">Font</span><div><Segments label="Font" value={now.face} onChange={(face) => change({ face: face as Face })} options={[{ value: 'sans', label: 'Plain' }, { value: 'serif', label: 'Book' }, { value: 'mono', label: 'Typed' }]} /></div></div>
            <SwitchRow title="Bold" checked={now.bold} onChange={(bold) => change({ bold })} />
          </>
        )
      })()
    )
    : about?.kind === 'box' ? <Inks label="Color" value={about.color} onChange={(color) => setMark({ color })} />
    : about?.kind === 'pen' ? <Inks label="Color" value={about.color} onChange={(color) => setMark({ color })} />
    : about?.kind === 'picture' ? <p className="dim">Drag to move it. Pull the corner to change its size.</p>
    : <p className="dim">Add text, draw, highlight or sign. {phone ? 'Open “Pages” to turn, move or remove pages.' : 'On the left you can turn, move and remove pages.'}</p>

  return (
    <Frame file={file} leave={leave} version={writing ?? pages} make={make} undo={history}>
      <div className="editor-main pdf-editor">
        {!phone && <aside className="pdf-strip scroll">{pageList}<Button size="s" icon={<FilePlusIcon size={17} />} busy={working} aria-haspopup="menu" onClick={addPages}>Add pages</Button></aside>}
        <div ref={stage} className="pdf-sheets scroll" onPointerDown={(e) => { if (!(e.target as HTMLElement).closest('[data-page]')) { keepText(); setPicked(null) } }}>
          {room > 0 && pages.map((p, i) => {
            const view = viewSize(p)
            const scale = Math.min(width / view.w, p.w > p.h === p.turn % 180 > 0 ? 1.9 : 1.6)
            return (
              <Sheet key={p.id} page={p} source={sources[p.source]!} width={view.w * scale} eager={i < 2}>
                <Marks
                  page={p} scale={scale} tool={tool} style={style} picked={picked} writing={writing && (writingPage.current === p.id || p.marks.some((m) => m.id === writing.id)) ? writing : null}
                  pick={(id) => { keepText(); setPicked(id) }} add={(m) => add(p, m)} change={setMark} settle={history.settle} remove={removeMark}
                  write={(m) => { keepText(); writingPage.current = p.id; setPicked(null); setWriting(m) }} typed={setWriting} done={keepText}
                />
              </Sheet>
            )
          })}
        </div>
        <aside className="editor-side">
          <div className="tool-tabs" role="tablist" aria-label="Tools">
            {TOOLS.map(({ key, label, Mark }) => <button key={key} type="button" role="tab" aria-selected={tool === key} onClick={() => { keepText(); choose(key) }}><Mark size={21} weight={tool === key ? 'fill' : 'regular'} /><span>{label}</span></button>)}
          </div>
          <div className="editor-options scroll">
            {options}
            {mark && !writing && <Button size="s" kind="quiet" icon={<TrashIcon size={17} />} onClick={removeMark}>Remove it</Button>}
            <div className="rule" />
            <div className="row wrap">
              <Button size="s" icon={<SignatureIcon size={18} />} onClick={() => setSigning(true)}>Sign</Button>
              <Button size="s" icon={<ImageIcon size={18} />} onClick={() => void pickFiles({ accept: 'image/*' }).then(async ([f]) => f && placePicture(await shrinkPicture(f, 2000), 0.5)).catch(toastError)}>Picture</Button>
              {phone && <Button size="s" icon={<SquaresFourIcon size={18} />} onClick={() => setStrip(true)}>Pages</Button>}
            </div>
          </div>
        </aside>
      </div>
      <Modal open={signing} onClose={() => setSigning(false)} title="Your signature" width={560}><Signing use={(src) => { setSigning(false); void placePicture(src, 0.34) }} /></Modal>
      <Modal open={strip} onClose={() => setStrip(false)} title="Pages" width={420}><div className="pdf-strip">{strip && pageList}<Button size="s" icon={<FilePlusIcon size={17} />} busy={working} aria-haspopup="menu" onClick={addPages}>Add pages</Button></div></Modal>
    </Frame>
  )
}

/** One page, drawn when it comes near the screen, with whatever lies on top of it. */
function Sheet({ page, source, width, eager, children }: { page: PageRef; source: Source; width: number; eager?: boolean; children?: React.ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(Boolean(eager))
  const box = useNearby<HTMLDivElement>(() => setNear(true), !near)
  const view = viewSize(page)
  useEffect(() => {
    if (near) void source.doc.getPage(page.index + 1).then((p) => canvas.current && drawPage(p, canvas.current, width, { rotation: page.turn })).catch(() => {})
  }, [near, source, page.index, page.turn, width])
  return (
    <div ref={box} className="pdf-page" {...(children ? { 'data-page': page.id } : {})} style={{ width, height: (width * view.h) / view.w }}>
      <canvas ref={canvas} aria-hidden />
      {children ?? <Marks page={page} scale={width / view.w} />}
    </div>
  )
}

interface MarksProps {
  page: PageRef
  scale: number
  tool?: Tool
  style?: { text: string; size: number; face: Face; bold: boolean; pen: string; width: number; mark: string; cover: string }
  picked?: number | null
  writing?: TextMark | null
  pick?: (id: number | null) => void
  add?: (mark: PdfMark) => void
  change?: (values: Partial<PdfMark>, label: string | null) => void
  settle?: () => void
  remove?: () => void
  write?: (mark: TextMark) => void
  typed?: (mark: TextMark) => void
  done?: () => void
}

function Marks({ page, scale, tool, style, picked, writing, pick, add, change, settle, remove, write, typed, done }: MarksProps) {
  const [live, setLive] = useState<PenMark | BoxMark | null>(null)
  const from = useRef<{ x: number; y: number; mark?: PdfMark; size?: boolean } | null>(null)
  const layer = useRef<HTMLDivElement>(null)
  const at = (e: { clientX: number; clientY: number }) => {
    const box = layer.current!.getBoundingClientRect()
    return toPage(page, scale, e.clientX - box.left, e.clientY - box.top)
  }
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || !tool || !style) return
    const [x, y] = at(e)
    if (tool === 'pick') return pick!(null)
    e.preventDefault()
    if (tool === 'text') {
      if (writing) return done!()
      const [tx, ty] = along(x, y, page.turn, 0, -style.size * 0.6)
      return write!({ kind: 'text', id: newId(), x: tx, y: ty, turn: page.turn, text: '', size: style.size, color: style.text, face: style.face, bold: style.bold })
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    from.current = { x, y }
    if (tool === 'pen') setLive({ kind: 'pen', id: newId(), points: [x, y], color: style.pen, width: style.width })
    else setLive({ kind: 'box', id: newId(), x, y, w: 0, h: 0, color: tool === 'mark' ? style.mark : style.cover, clear: tool === 'mark' })
  }
  const move = (e: PointerEvent) => {
    if (!live || !from.current) return
    if (live.kind === 'pen') {
      const steps = e.nativeEvent.getCoalescedEvents?.() ?? []
      setLive({ ...live, points: [...live.points, ...(steps.length ? steps : [e]).flatMap((s) => at(s))] })
    } else {
      const [x, y] = at(e)
      setLive({ ...live, x: Math.min(x, from.current.x), y: Math.min(y, from.current.y), w: Math.abs(x - from.current.x), h: Math.abs(y - from.current.y) })
    }
  }
  const up = () => {
    if (live && (live.kind === 'pen' || (live.w > 3 && live.h > 3))) add!(live)
    setLive(null)
    from.current = null
  }
  const grab = (m: PdfMark, size = false) => (e: PointerEvent) => {
    if (e.button !== 0 || !pick || (tool !== 'pick' && !(tool === 'text' && m.kind === 'text'))) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    pick(m.id)
    const [x, y] = at(e)
    from.current = { x, y, mark: m, size }
  }
  const drag = (e: PointerEvent) => {
    const f = from.current
    if (!f?.mark) return
    const [x, y] = at(e)
    const dx = x - f.x, dy = y - f.y
    if (Math.abs(dx) + Math.abs(dy) < 0.6 / scale) return
    const m = f.mark
    if (m.kind === 'pen') return change!({ points: m.points.map((v, i) => v + (i % 2 ? dy : dx)) } as Partial<PenMark>, 'move')
    if (!f.size) return change!({ x: m.x + dx, y: m.y + dy }, 'move')
    if (m.kind === 'box') return change!({ w: Math.max(4, m.w + dx), h: Math.max(4, m.h + dy) }, 'resize')
    const reach = Math.hypot(x - m.x, y - m.y) / (Math.hypot(f.x - m.x, f.y - m.y) || 1)
    change!(m.kind === 'text' ? { size: Math.min(300, Math.max(4, m.size * reach)) } : { w: Math.max(6, m.w * reach), h: Math.max(6, (m.w * reach * m.h) / m.w) }, 'resize')
  }
  const drop = () => { from.current = null; settle?.() }
  const keys = (m: PdfMark) => (e: KeyboardEvent) => {
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return remove!() }
    if (e.key === 'Enter' && m.kind === 'text') { e.preventDefault(); return write!(m) }
    if (e.key === 'Escape') { e.stopPropagation(); return pick!(null) }
    const step = e.shiftKey ? 12 : 2
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
    if (!by || m.kind === 'pen') return
    e.preventDefault()
    const [x, y] = along(m.x, m.y, page.turn, by[0]!, by[1]!)
    change!({ x, y }, 'move')
  }
  const box = (m: TextMark | BoxMark | PictureMark): CSSProperties => {
    const size = m.kind === 'text' ? textSize(m) : m
    return { left: m.x, top: m.y, width: size.w, height: size.h, transform: m.kind !== 'box' && m.turn ? `rotate(${-m.turn}deg)` : undefined, '--k': 1 / scale } as CSSProperties
  }
  const all: PdfMark[] = live ? [...page.marks, live] : page.marks
  return (
    <div ref={layer} className="pdf-layer" data-tool={tool} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <div className="pdf-marks" style={{ width: page.w, height: page.h, transform: `matrix(${pageMatrix(page, scale).join(',')})` }}>
        {all.map((m) => {
          if (writing?.id === m.id) return null
          const on = picked === m.id
          const events = { onPointerDown: grab(m), onPointerMove: drag, onPointerUp: drop, onPointerCancel: drop, onKeyDown: keys(m), onKeyUp: settle }
          if (m.kind === 'pen')
            return (
              <svg key={m.id} className="pdf-pen" width={page.w} height={page.h} viewBox={`0 0 ${page.w} ${page.h}`}>
                <path d={penPath(m.points)} stroke={m.color} strokeWidth={m.width} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                {tool === 'pick' && <path d={penPath(m.points)} className="pdf-pen-grab" data-on={on} strokeWidth={Math.max(12 / scale, m.width + 4)} tabIndex={0} role="button" aria-label="Drawing" {...events} />}
              </svg>
            )
          return (
            <div
              key={m.id} className={`pdf-mark pdf-${m.kind}`} data-on={on} {...(tool ? { role: 'button', tabIndex: 0, 'aria-label': m.kind === 'text' ? `Text: ${m.text}` : m.kind === 'box' ? (m.clear ? 'Highlight' : 'Cover') : 'Picture', ...events } : {})} onDoubleClick={() => m.kind === 'text' && write?.(m)}
              style={{ ...box(m), ...(m.kind === 'box' ? { background: m.color, opacity: m.clear ? 0.4 : 1 } : m.kind === 'text' ? { font: `${m.bold ? 'bold ' : ''}${m.size}px/${LINE} ${FACES[m.face].css}`, color: m.color } : {}) }}
            >
              {m.kind === 'text' ? m.text : m.kind === 'picture' ? <img src={m.src} alt="" draggable={false} /> : null}
              {on && <span className="text-grip" aria-hidden onPointerDown={grab(m, true)} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop} />}
            </div>
          )
        })}
        {writing && (
          <textarea
            className="pdf-mark pdf-writing" aria-label="Text" autoFocus spellCheck={false} value={writing.text} wrap="off" onPointerDown={(e) => e.stopPropagation()} onChange={(e) => typed!({ ...writing, text: e.target.value })} onBlur={(e) => { if (!(e.relatedTarget as HTMLElement | null)?.closest('.editor-side')) done!() }}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); done!() } }}
            style={{ ...box(writing), width: textSize(writing).w + writing.size, font: `${writing.bold ? 'bold ' : ''}${writing.size}px/${LINE} ${FACES[writing.face].css}`, color: writing.color }}
          />
        )}
      </div>
    </div>
  )
}

function penPath(p: number[]): string {
  let d = `M${p[0]} ${p[1]}`
  if (p.length === 2) return `${d}l.01 0`
  for (let i = 2; i < p.length - 2; i += 2) d += `Q${p[i]} ${p[i + 1]} ${(p[i]! + p[i + 2]!) / 2} ${(p[i + 1]! + p[i + 3]!) / 2}`
  return `${d}L${p.at(-2)} ${p.at(-1)}`
}

/** A pad to sign on. The signature stays in this browser only, for next time. */
function Signing({ use }: { use: (src: string) => void }) {
  const [kept, setKept] = useState(() => localStorage.getItem('signature'))
  const [lines, setLines] = useState<number[][]>([])
  const pad = useRef<SVGSVGElement>(null)
  const drawing = useRef(false)
  const at = (e: { clientX: number; clientY: number }) => {
    const box = pad.current!.getBoundingClientRect()
    return [((e.clientX - box.left) / box.width) * 520, ((e.clientY - box.top) / box.height) * 200]
  }
  const finish = async () => {
    const all = lines.flat()
    const xs = all.filter((_, i) => i % 2 === 0), ys = all.filter((_, i) => i % 2)
    const [x, y] = [Math.min(...xs) - 5, Math.min(...ys) - 5]
    const [w, h] = [Math.max(...xs) + 5 - x, Math.max(...ys) + 5 - y]
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.ceil(w * 3), height: Math.ceil(h * 3) })
    const c = canvas.getContext('2d')!
    c.scale(3, 3)
    c.translate(-x, -y)
    c.lineCap = c.lineJoin = 'round'
    c.lineWidth = 3.4
    c.strokeStyle = '#10182c'
    for (const line of lines) c.stroke(new Path2D(penPath(line)))
    const src = canvas.toDataURL('image/png')
    try { localStorage.setItem('signature', src) } catch { /* Storage can be full or switched off. */ }
    use(src)
  }
  if (kept)
    return (
      <div className="form">
        <div className="sign-pad"><img src={kept} alt="Your saved signature" /></div>
        <div className="row"><Button kind="quiet" icon={<XIcon size={16} />} onClick={() => { localStorage.removeItem('signature'); setKept(null) }}>Draw a new one</Button><span className="grow" /><Button kind="main" onClick={() => use(kept)}>Place it</Button></div>
      </div>
    )
  return (
    <div className="form">
      <p className="dim">Sign with your finger, a pen or the mouse.</p>
      <svg
        ref={pad} className="sign-pad" viewBox="0 0 520 200" role="img" aria-label="Signature pad"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; setLines([...lines, at(e)]) }}
        onPointerMove={(e) => { if (!drawing.current) return; const steps = e.nativeEvent.getCoalescedEvents?.() ?? []; const points = (steps.length ? steps : [e]).flatMap(at); setLines((l) => [...l.slice(0, -1), [...l.at(-1)!, ...points]]) }}
        onPointerUp={() => { drawing.current = false }} onPointerCancel={() => { drawing.current = false }}
      >
        <path d="M40 156H480" stroke="#c4c7cf" strokeWidth="1.5" />
        {lines.map((l, i) => <path key={i} d={penPath(l)} stroke="#10182c" strokeWidth="3.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />)}
      </svg>
      <div className="row"><Button kind="quiet" disabled={!lines.length} onClick={() => setLines([])}>Clear</Button><span className="grow" /><Button kind="main" disabled={!lines.length} onClick={() => void finish()}>Place it</Button></div>
    </div>
  )
}
