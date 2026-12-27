import { useEffect, useRef, useState } from 'react'
import { ArrowClockwiseIcon, ArrowCounterClockwiseIcon, DesktopIcon, DeviceMobileIcon, EraserIcon, LinkIcon, ListBulletsIcon, ListNumbersIcon, PaintBucketIcon, PlusIcon, SelectionIcon, SlidersHorizontalIcon, StackIcon, TagIcon, TextBIcon, TextItalicIcon, TextUnderlineIcon, type Icon } from '@phosphor-icons/react'
import { blockId, MOST, newBlock, readDesign, renderDesign, type Block, type BlockType, type Design } from '@shared/blocks'
import { shrinkPicture } from '@/lib/files'
import { useMedia, usePhone } from '@/lib/hooks'
import { Button, IconButton, Modal, Segments, toast, toastError } from '@/ui'
import { Sortable } from '@/ui/Sortable'
import { BlankButton } from '@/parts/Blanks'
import { choosePicture } from '@/parts/choosePicture'
import { CodeEditor, type CodeHandle } from '@/parts/CodeEditor'
import { colorMenu, COLORS, editLink, NO_MARKS } from '@/parts/HtmlEditor'
import { useHistory } from '@/pages/edit/Frame'
import { BlockActions, BlockOptions, BLOCKS, PageOptions, SECTIONS, summaryOf } from './blocks'
import { Canvas, dragged, type CanvasHandle } from './Canvas'
import type { WorkProps } from './TemplateEditor'

type Tab = 'add' | 'order' | 'block' | 'page' | 'details'
const TABS: { key: Tab; label: string; Mark: Icon }[] = [
  { key: 'add', label: 'Add', Mark: PlusIcon }, { key: 'order', label: 'Order', Mark: StackIcon }, { key: 'block', label: 'Block', Mark: SelectionIcon }, { key: 'page', label: 'Page', Mark: SlidersHorizontalIcon }, { key: 'details', label: 'Details', Mark: TagIcon },
]

/** Templates made of blocks: write on the page, everything else is at the side. */
export default function Builder({ template, content, changed, details, bar }: WorkProps) {
  const phone = usePhone()
  const wide = useMedia('(min-width: 1180px)')
  const [start] = useState(() => readDesign(template.design)!)
  const history = useHistory<Design>(start)
  const design = history.now
  // Text typed quickly must build on the text before it, even if the screen has not caught up yet.
  const latest = useRef(design)
  latest.current = design
  const canvas = useRef<CanvasHandle>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>(phone || !wide ? 'add' : 'block')
  const [narrow, setNarrow] = useState(false)
  const [marks, setMarks] = useState(NO_MARKS)
  const [code, setCode] = useState(false)
  const codeBox = useRef<CodeHandle>(null)
  const pause = useRef(0)
  const index = design.blocks.findIndex((b) => b.id === picked)
  const block = design.blocks[index] ?? null
  content.current = () => ({ design: latest.current, html: renderDesign(latest.current, { title: template.name }) })
  useEffect(() => changed(design), [design])
  useEffect(() => { if (wide && (tab === 'add' || tab === 'order')) setTab('block') }, [wide])

  const push = (next: Design, label: string | null = null) => {
    latest.current = next
    history.push(next, label)
    return next
  }
  const setBlocks = (blocks: Block[], label: string | null = null) => push({ ...latest.current, blocks }, label)
  const setBlock = (id: string, values: Record<string, unknown>, label?: string) => setBlocks(latest.current.blocks.map((b) => (b.id === id ? ({ ...b, ...values } as Block) : b)), label ? `${id}${label}` : null)
  const select = (id: string | null) => {
    if (id !== picked) setPicked(id)
    if (id && tab !== 'block' && !(phone && tab === 'order')) setTab('block')
  }
  const type = (id: string, field: string, value: string): Design => {
    clearTimeout(pause.current)
    pause.current = window.setTimeout(history.settle, 900)
    const change = (thing: unknown, path: string[]): unknown => {
      const [step, ...rest] = path
      if (step === undefined) return value
      if (Array.isArray(thing)) return thing.map((x, i) => (i === Number(step) ? change(x, rest) : x))
      return { ...(thing as object), [step]: change((thing as Record<string, unknown>)[step], rest) }
    }
    return setBlocks(latest.current.blocks.map((b) => (b.id === id ? (change(b, field.split('.')) as Block) : b)), `${id}${field}`)
  }
  const insert = (blocks: Block[], at = index < 0 ? latest.current.blocks.length : index + 1) => {
    if (!blocks.length) return
    if (latest.current.blocks.length + blocks.length > MOST.blocks) return void toast(`A template can have up to ${MOST.blocks} blocks.`)
    setBlocks([...latest.current.blocks.slice(0, at), ...blocks, ...latest.current.blocks.slice(at)])
    setPicked(blocks[0]!.id)
    if (!phone) setTab('block')
    setTimeout(() => canvas.current?.reveal(blocks[0]!.id), 60)
  }
  /** New blocks take the colors of the page they join. */
  const fresh = (kind: BlockType) => (kind === 'button' ? newBlock('button', { fill: design.text, ink: design.body }) : newBlock(kind))
  const move = (by: 1 | -1) => {
    const blocks = [...latest.current.blocks]
    ;[blocks[index], blocks[index + by]] = [blocks[index + by]!, blocks[index]!]
    setBlocks(blocks)
    setTimeout(() => canvas.current?.reveal(picked!), 60)
  }
  const copy = () => block && insert([{ ...structuredClone(block), id: blockId() }])
  const remove = () => {
    if (!block) return
    const blocks = latest.current.blocks.filter((b) => b.id !== block.id)
    setBlocks(blocks)
    setPicked(blocks[Math.min(index, blocks.length - 1)]?.id ?? null)
  }
  const key = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey
    const typing = Boolean((e.target as HTMLElement).closest?.('[data-edit],input,textarea,select,.cm-editor,[role=dialog]'))
    const what = e.key.toLowerCase()
    if (mod && what === 'z' && (!typing || (e.target as HTMLElement).closest('[data-edit]'))) { e.preventDefault(); if (e.shiftKey) history.redo(); else history.undo() }
    else if (mod && what === 'y' && (!typing || (e.target as HTMLElement).closest('[data-edit]'))) { e.preventDefault(); history.redo() }
    else if (mod && what === 'k' && (e.target as HTMLElement).closest('[data-edit]')) { e.preventDefault(); link() }
    else if (mod && what === 's' && (e.target as Node).ownerDocument !== document) { e.preventDefault(); dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true })) }
    else if (e.key === 'Escape' && typing) (e.target as HTMLElement).blur()
    else if (!typing && block && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); remove() }
  }
  useEffect(() => {
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  const link = () => canvas.current?.frame() && void editLink(canvas.current, canvas.current.frame()!)
  const run = (name: string, value?: string) => () => canvas.current?.command(name, value)
  const tools = (lists: boolean) => (
    <div className="row wrap text-tools" role="toolbar" aria-label="Formatting" onMouseDown={(e) => e.preventDefault()}>
      <IconButton label="Bold" keys="Ctrl B" on={marks.bold} onClick={run('bold')}><TextBIcon size={18} weight="bold" /></IconButton>
      <IconButton label="Italic" keys="Ctrl I" on={marks.italic} onClick={run('italic')}><TextItalicIcon size={18} /></IconButton>
      <IconButton label="Underline" keys="Ctrl U" on={marks.underline} onClick={run('underline')}><TextUnderlineIcon size={18} /></IconButton>
      <IconButton label="Text color" onClick={(e) => colorMenu(e.currentTarget, 'Text color', COLORS, (c) => canvas.current?.command('foreColor', c))}><PaintBucketIcon size={18} /></IconButton>
      <IconButton label="Link" keys="Ctrl K" on={Boolean(marks.link)} onClick={link}><LinkIcon size={18} /></IconButton>
      {lists && <IconButton label="Bulleted list" on={marks.insertUnorderedList} onClick={run('insertUnorderedList')}><ListBulletsIcon size={18} /></IconButton>}
      {lists && <IconButton label="Numbered list" on={marks.insertOrderedList} onClick={run('insertOrderedList')}><ListNumbersIcon size={18} /></IconButton>}
      <BlankButton insert={(text) => canvas.current?.command('insertText', text)} />
      <IconButton label="Clear formatting" onClick={run('removeFormat')}><EraserIcon size={18} /></IconButton>
    </div>
  )

  const palette = (
    <>
      <div className="palette">
        {(Object.keys(BLOCKS) as BlockType[]).map((kind) => {
          const { label, Mark } = BLOCKS[kind]
          return <button key={kind} type="button" draggable onDragStart={(e) => { dragged.current = kind; e.dataTransfer.setData('text/plain', label); e.dataTransfer.effectAllowed = 'copy' }} onDragEnd={() => { dragged.current = null }} onClick={() => insert([fresh(kind)])}><Mark size={20} />{label}</button>
        })}
      </div>
      <div className="row wrap" style={{ gap: 6 }}>{SECTIONS.map((s) => <button key={s.label} type="button" className="chip" onClick={() => insert(s.make(design))}>{s.label}</button>)}</div>
    </>
  )
  const order = design.blocks.length ? (
    <div className="outline">
      <Sortable items={design.blocks} idOf={(b) => b.id} label="Move block" onOrder={(blocks) => setBlocks(blocks)}>
        {(b, handle) => {
          const { Mark } = BLOCKS[b.type]
          return <div className="outline-item" data-on={b.id === picked}>{handle}<button type="button" onClick={() => { select(b.id); canvas.current?.reveal(b.id) }}><Mark size={17} /><span className="cut">{summaryOf(b)}</span></button></div>
        }}
      </Sortable>
    </div>
  ) : null
  const pane = {
    add: palette,
    order: order ?? <p className="dim">Nothing here yet.</p>,
    block: block ? (
      <>
        <div className="row"><strong className="grow">{BLOCKS[block.type].label}</strong><BlockActions first={index === 0} last={index === design.blocks.length - 1} move={move} copy={copy} remove={remove} /></div>
        <BlockOptions key={block.id} block={block} design={design} set={(values, label) => setBlock(block.id, values, label)} settle={history.settle} tools={tools} editHtml={() => setCode(true)} />
      </>
    ) : (
      <p className="dim">{design.blocks.length ? 'Click a part of the message to change it.' : 'Add a block first.'}</p>
    ),
    page: <PageOptions design={design} set={(values, label) => push({ ...latest.current, ...values }, label ?? null)} settle={history.settle} />,
    details,
  }[tab]
  return (
    <>
      {bar({
        left: (
          <>
            {!phone && <Segments label="Screen" value={narrow ? 'phone' : 'desktop'} onChange={(v) => setNarrow(v === 'phone')} options={[{ value: 'desktop', label: '', icon: <DesktopIcon size={18} aria-label="Computer" /> }, { value: 'phone', label: '', icon: <DeviceMobileIcon size={18} aria-label="Phone" /> }]} />}
            <IconButton label="Undo" keys="Ctrl Z" disabled={!history.canUndo} onClick={history.undo}><ArrowCounterClockwiseIcon size={20} /></IconButton>
            <IconButton label="Redo" keys="Ctrl Y" disabled={!history.canRedo} onClick={history.redo}><ArrowClockwiseIcon size={20} /></IconButton>
          </>
        ),
      })}
      <div className="editor-main">
        {wide && <aside className="builder-left scroll">{palette}{order && <><div className="rule" />{order}</>}</aside>}
        <div className="canvas-room" style={{ background: design.page }}>
          <Canvas
            ref={canvas} design={design} selected={picked} select={select} type={type} narrow={narrow} onMarks={setMarks} onKey={key} insert={(kind, at) => insert([fresh(kind)], at)}
            picture={(id, col, at) => choosePicture(at, (src) => (col === null ? setBlock(id, { src }) : setBlock(id, { columns: (latest.current.blocks.find((b) => b.id === id) as Extract<Block, { type: 'columns' }>).columns.map((c, i) => (i === col ? { ...c, src } : c)) })))}
            dropPictures={(files, at) => void Promise.all(files.map(async (f) => newBlock('image', { src: await shrinkPicture(f) }))).then((blocks) => insert(blocks, at)).catch(toastError)}
          />
        </div>
        <aside className="editor-side">
          <div className="tool-tabs" role="tablist" aria-label="Options">
            {TABS.filter((t) => !wide || (t.key !== 'add' && t.key !== 'order')).map(({ key: k, label, Mark }) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}><Mark size={21} weight={tab === k ? 'fill' : 'regular'} /><span>{label}</span></button>)}
          </div>
          <div className="editor-options scroll" key={`${tab}${tab === 'block' ? picked : ''}`}>{pane}</div>
        </aside>
      </div>
      <Modal open={code && block?.type === 'html'} onClose={() => setCode(false)} title="HTML of this block" width={860} footer={<Button kind="main" onClick={() => { setBlock(block!.id, { html: codeBox.current!.text() }); setCode(false) }}>Use this HTML</Button>}>
        {block?.type === 'html' && <div className="code-box"><CodeEditor ref={codeBox} start={block.html} name="block.html" label="HTML of this block" onChange={() => {}} autoFocus /></div>}
      </Modal>
    </>
  )
}
