import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react'
import { renderDesign, type BlockType, type Design } from '@shared/blocks'
import { policy, SANDBOX } from '@/lib/frame'
import { useEvent } from '@/lib/hooks'
import { closeMenu } from '@/ui'
import { cleanPaste, readMarks, type Marks } from '@/parts/HtmlEditor'

export interface CanvasHandle { doc(): Document | null; frame(): HTMLIFrameElement | null; command(name: string, value?: string): void; reveal(id: string): void }

/** What is being dragged over from the list of blocks. Drags between a page and its frame can't carry more. */
export const dragged: { current: BlockType | null } = { current: null }

const EDITING = `html{color-scheme:light}body{min-height:100vh;caret-color:auto}
[data-block]>td{position:relative;cursor:pointer;outline:2px solid transparent;outline-offset:-2px;transition:outline-color .12s}
[data-block]:hover>td{outline-color:rgb(124 92 255 / .4)}[data-block][data-on]>td{outline-color:#7c5cff}
[data-edit]{cursor:text;outline:none;min-height:1em}[data-edit]:empty::before{content:'Write here';opacity:.45}
[data-empty]{cursor:pointer}img{cursor:pointer}
#np-line{position:absolute;height:4px;border-radius:2px;background:#7c5cff;pointer-events:none;z-index:9}
.np-nothing{padding:90px 30px;text-align:center;font:16px/1.5 Arial,sans-serif;color:#77776f}`

interface Props {
  ref: Ref<CanvasHandle>
  design: Design
  selected: string | null
  select: (id: string | null) => void
  /** Text typed on the page. Gives back the new design, which is already on screen. */
  type: (id: string, field: string, value: string) => Design
  picture: (id: string, column: number | null, at: { x: number; y: number }) => void
  insert: (type: BlockType, index: number) => void
  dropPictures: (files: File[], index: number) => void
  onMarks: (marks: Marks) => void
  onKey: (event: KeyboardEvent) => void
  narrow: boolean
}

/** The message as it will look, where every text can be clicked and changed. */
export function Canvas({ ref, design, selected, select, type, picture, insert, dropPictures, onMarks, onKey, narrow }: Props) {
  const frame = useRef<HTMLIFrameElement>(null)
  const shown = useRef<Design | null>(null)
  const ready = useRef(false)
  const host = useRef<{ id: string; field: string } | null>(null)
  const doc = () => frame.current?.contentDocument ?? null
  const find = (id: string, field?: string) => doc()?.querySelector<HTMLElement>(`[data-block="${id}"]${field ? ` [data-edit="${field}"]` : ''}`) ?? null

  const paint = () => {
    const d = doc()
    if (!d || !ready.current || shown.current === design) return
    const caret = readCaret(d)
    const next = new DOMParser().parseFromString(renderDesign(design, { editing: true }), 'text/html')
    d.getElementById('np-style')!.textContent = `${[...next.querySelectorAll('style')].map((s) => s.textContent).join('\n')}\n${EDITING}`
    d.body.setAttribute('style', next.body.getAttribute('style') ?? '')
    d.body.innerHTML = design.blocks.length ? next.body.innerHTML : '<div class="np-nothing">Add the first block from the list.</div>'
    for (const el of d.body.querySelectorAll<HTMLElement>('[data-edit]')) {
      el.contentEditable = 'true'
      el.spellcheck = true
    }
    shown.current = design
    if (caret) writeCaret(d, caret)
  }
  const mark = () => {
    doc()?.querySelectorAll('[data-on]').forEach((el) => el.removeAttribute('data-on'))
    if (selected) find(selected)?.setAttribute('data-on', '')
  }
  // Before the next key press, not after it: a late redraw would put an older text back under the cursor.
  useLayoutEffect(() => { paint(); mark() })

  const save = (el: HTMLElement) => {
    const id = el.closest<HTMLElement>('[data-block]')?.dataset.block
    const field = el.dataset.edit
    if (id && field) shown.current = type(id, field, field === 'label' ? (el.textContent ?? '') : el.innerHTML.replace(/&nbsp;(?=\S)/g, ' '))
  }
  const input = useEvent((e: Event) => {
    const el = (e.target as HTMLElement).closest?.<HTMLElement>('[data-edit]')
    if (el) save(el)
  })
  const click = useEvent((e: MouseEvent) => {
    const target = e.target as HTMLElement
    if (target.closest('a')) e.preventDefault()
    const id = target.closest<HTMLElement>('[data-block]')?.dataset.block ?? null
    select(id)
    const box = frame.current!.getBoundingClientRect()
    if (id && (target.closest('[data-empty]') || (target.tagName === 'IMG' && target.closest('[data-col]')))) picture(id, target.closest<HTMLElement>('[data-col]') ? Number(target.closest<HTMLElement>('[data-col]')!.dataset.col) : null, { x: box.left + e.clientX, y: box.top + e.clientY })
  })
  const focus = useEvent((e: FocusEvent) => {
    const el = (e.target as HTMLElement).closest?.<HTMLElement>('[data-edit]')
    const id = el?.closest<HTMLElement>('[data-block]')?.dataset.block
    if (!el || !id) return
    host.current = { id, field: el.dataset.edit! }
    select(id)
  })
  const marks = useEvent(() => onMarks(readMarks(doc()!)))
  const key = useEvent((e: KeyboardEvent) => {
    const el = (e.target as HTMLElement).closest?.<HTMLElement>('[data-edit]')
    if (e.key === 'Enter' && el && !e.isComposing) {
      const field = el.dataset.edit!
      if (field === 'label') return e.preventDefault()
      // One key press is one new line, everywhere except in a list, where it is the next point.
      if (doc()!.getSelection()?.anchorNode?.parentElement?.closest('li')) return
      e.preventDefault()
      doc()!.execCommand('insertLineBreak')
      return
    }
    onKey(e)
  })
  const paste = useEvent((e: ClipboardEvent) => {
    const el = (e.target as HTMLElement).closest?.<HTMLElement>('[data-edit]')
    if (!el) return
    e.preventDefault()
    const html = e.clipboardData?.getData('text/html')
    const text = e.clipboardData?.getData('text/plain') ?? ''
    if (html && /(^|\.)html$|^html$/.test(el.dataset.edit!)) doc()!.execCommand('insertHTML', false, cleanPaste(html))
    else doc()!.execCommand('insertText', false, el.dataset.edit === 'label' ? text.replace(/\s+/g, ' ') : text)
  })

  /* ---------- Dropping blocks and pictures ---------- */
  const spot = (y: number) => {
    const rows = [...doc()!.querySelectorAll<HTMLElement>('[data-block]')]
    const boxes = rows.map((r) => r.getBoundingClientRect())
    const found = boxes.findIndex((b) => y < (b.top + b.bottom) / 2)
    const index = found < 0 ? rows.length : found
    const at = boxes[index] ?? boxes.at(-1)
    return { index, y: at ? (boxes[index] ? at.top : at.bottom) : 60, left: at?.left ?? 40, width: at?.width ?? 300 }
  }
  const line = (y: number | null) => {
    const d = doc()!
    let el = d.getElementById('np-line')
    if (y === null) return el?.remove()
    const at = spot(y)
    if (!el) {
      el = d.createElement('div')
      el.id = 'np-line'
      d.body.append(el)
    }
    el.style.cssText = `top:${at.y + d.defaultView!.scrollY - 2}px;left:${at.left}px;width:${at.width}px`
  }
  const files = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes('Files'))
  const over = useEvent((e: DragEvent) => {
    if (!dragged.current && !files(e)) return
    e.preventDefault()
    line(e.clientY)
  })
  const leave = useEvent((e: DragEvent) => !e.relatedTarget && line(null))
  const drop = useEvent((e: DragEvent) => {
    if (!dragged.current && !files(e)) return
    e.preventDefault()
    line(null)
    const { index } = spot(e.clientY)
    if (dragged.current) insert(dragged.current, index)
    else dropPictures([...e.dataTransfer!.files].filter((f) => f.type.startsWith('image/')), index)
    dragged.current = null
  })

  const loaded = () => {
    const d = doc()
    if (!d?.body) return
    d.addEventListener('input', input)
    d.addEventListener('click', click)
    d.addEventListener('focusin', focus)
    d.addEventListener('selectionchange', marks)
    d.addEventListener('keydown', key)
    d.addEventListener('paste', paste)
    d.addEventListener('dragover', over)
    d.addEventListener('dragleave', leave)
    d.addEventListener('drop', drop)
    d.addEventListener('pointerdown', closeMenu)
    try {
      d.execCommand('styleWithCSS', false, 'true')
    } catch {
      // Older browsers lack it; the text is still editable.
    }
    ready.current = true
    shown.current = null
    paint()
    mark()
  }

  useImperativeHandle(ref, () => ({
    doc,
    frame: () => frame.current,
    command: (name, value) => {
      const d = doc()
      const at = host.current
      const el = at && find(at.id, at.field)
      if (!d || !el) return
      if (d.activeElement !== el) el.focus()
      d.execCommand(name, false, value)
      save(el)
      marks()
    },
    reveal: (id) => find(id)?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }),
  }))

  return <iframe ref={frame} className="canvas" data-narrow={narrow} title="Template" sandbox={SANDBOX} srcDoc={PAGE} onLoad={loaded} />
}
const PAGE = `<!doctype html><html><head>${policy('all')}<meta name="viewport" content="width=device-width"><style id="np-style"></style></head><body></body></html>`

/* ---------- The text cursor survives a redraw ---------- */
interface Caret { id: string; field: string; start: number; end: number }

function readCaret(doc: Document): Caret | null {
  const el = doc.activeElement?.closest<HTMLElement>('[data-edit]')
  const id = el?.closest<HTMLElement>('[data-block]')?.dataset.block
  const selection = doc.getSelection()
  if (!el || !id || !selection?.rangeCount || !doc.hasFocus()) return null
  const range = selection.getRangeAt(0)
  const before = doc.createRange()
  before.selectNodeContents(el)
  before.setEnd(range.startContainer, range.startOffset)
  const start = before.toString().length
  return { id, field: el.dataset.edit!, start, end: start + range.toString().length }
}

function writeCaret(doc: Document, caret: Caret) {
  const el = doc.querySelector<HTMLElement>(`[data-block="${caret.id}"] [data-edit="${caret.field}"]`)
  if (!el) return
  el.focus({ preventScroll: true })
  const range = doc.createRange()
  range.selectNodeContents(el)
  range.collapse(false)
  const walk = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let passed = 0
  let started = false
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const length = node.nodeValue!.length
    if (!started && passed + length >= caret.start) {
      range.setStart(node, caret.start - passed)
      range.setEnd(node, Math.min(length, caret.start - passed))
      started = true
    }
    if (passed + length >= caret.end) {
      range.setEnd(node, caret.end - passed)
      break
    }
    passed += length
  }
  const selection = doc.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}
