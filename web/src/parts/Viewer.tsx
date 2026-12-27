import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { create } from 'zustand'
import { CaretLeftIcon, CaretRightIcon, DotsThreeVerticalIcon, DownloadSimpleIcon, PencilSimpleIcon, XIcon } from '@phosphor-icons/react'
import { parseCsv } from '@/lib/csv'
import { download } from '@/lib/files'
import { extensionOf, size } from '@/lib/format'
import { COLUMN, isPlain, policy, SANDBOX, withHead } from '@/lib/frame'
import { KIND_ICONS, kindOf } from '@/lib/kinds'
import { Button, Empty, FullScreen, IconButton, Loading, openMenu, Problem, type MenuEntry } from '@/ui'

const PdfView = lazy(() => import('./PdfView'))

/** Something to look at: an attachment, a stored file, or one that is about to be sent. */
export interface ViewItem {
  key: string
  name: string
  mime: string
  size: number
  url: string
  download: string
  edit?: () => void
  /** Another place that can show the file when this app can't. */
  link?: { label: string; href: string }
  menu?: MenuEntry[]
}
const useViewer = create<{ items: ViewItem[]; index: number }>(() => ({ items: [], index: 0 }))
export const openViewer = (items: ViewItem[], index = 0) => useViewer.setState({ items, index })
export const closeViewer = () => useViewer.setState({ items: [] })

export function Viewer() {
  const { items, index } = useViewer()
  const item = items[index]
  const step = (by: number) => items.length > 1 && useViewer.setState({ index: (index + by + items.length) % items.length })
  return (
    <FullScreen open={Boolean(item)} onClose={closeViewer} label={item?.name ?? 'File'} className="viewer">
      {item && (
        <div className="col" style={{ height: '100%' }} onKeyDown={(e) => { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1) }}>
          <header className="viewer-head">
            <div className="col grow">
              <strong className="cut">{item.name}</strong>
              <span className="faint small">{size(item.size)}{items.length > 1 && `, ${index + 1} of ${items.length}`}</span>
            </div>
            {item.edit && <Button size="s" icon={<PencilSimpleIcon size={17} />} onClick={() => { closeViewer(); item.edit!() }}>Edit</Button>}
            <IconButton label="Download" onClick={() => download(item.download, item.name)}><DownloadSimpleIcon size={20} /></IconButton>
            {item.menu && <IconButton label="More" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, item.menu!, { align: 'end' })}><DotsThreeVerticalIcon size={20} weight="bold" /></IconButton>}
            <IconButton label="Close" keys="Esc" onClick={closeViewer} data-autofocus><XIcon size={21} /></IconButton>
          </header>
          <div className="viewer-stage">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div key={item.key} className="viewer-item" initial={{ opacity: 0, scale: 0.985 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
                <Suspense fallback={<Loading />}><Content item={item} /></Suspense>
              </motion.div>
            </AnimatePresence>
            {items.length > 1 && (
              <>
                <IconButton className="viewer-step" style={{ left: 12 }} label="Previous" onClick={() => step(-1)}><CaretLeftIcon size={24} /></IconButton>
                <IconButton className="viewer-step" style={{ right: 12 }} label="Next" onClick={() => step(1)}><CaretRightIcon size={24} /></IconButton>
              </>
            )}
          </div>
        </div>
      )}
    </FullScreen>
  )
}

const Center = ({ children }: { children: ReactNode }) => <div className="viewer-center">{children}</div>

function Content({ item }: { item: ViewItem }) {
  const kind = kindOf(item)
  switch (kind) {
    case 'image':
      return <Picture item={item} />
    case 'pdf':
      return <Pdf url={item.url} />
    case 'video':
      return <Center><video src={item.url} controls autoPlay style={{ maxWidth: '100%', maxHeight: '100%' }} /></Center>
    case 'audio':
      return <Center><audio src={item.url} controls autoPlay style={{ width: 'min(520px, 88vw)' }} /></Center>
    case 'text':
    case 'code':
    case 'csv':
    case 'html':
      return item.size > 3_000_000 ? <Unseen item={item} text="This file is too long to show here." /> : <TextContent item={item} kind={kind} />
    default:
      return <Unseen item={item} text="There is no preview for this type of file." />
  }
}

function Unseen({ item, text }: { item: ViewItem; text: string }) {
  const Mark = KIND_ICONS[kindOf(item)]
  return (
    <Empty icon={<Mark size={54} weight="light" />} title={item.name} action={<div className="row wrap">{item.link && <a className="btn" data-kind="main" href={item.link.href} target="_blank" rel="noreferrer">{item.link.label}</a>}<Button kind={item.link ? 'quiet' : 'main'} icon={<DownloadSimpleIcon size={18} />} onClick={() => download(item.download, item.name)}>Download</Button></div>}>
      {item.link ? 'Documents open in Google’s own editor.' : text}
    </Empty>
  )
}

function Picture({ item }: { item: ViewItem }) {
  const [large, setLarge] = useState(false)
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(false)
  // Drawings in SVG are handed over as text, and only ever shown as a picture, where they can't run anything.
  const svg = extensionOf(item.name) === 'svg' || item.mime === 'image/svg+xml'
  const [src, setSrc] = useState(svg ? '' : item.url)
  useEffect(() => {
    if (!svg) return
    let url = ''
    fetch(item.url).then((r) => (r.ok ? r.text() : Promise.reject(new Error()))).then((text) => setSrc((url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' })))), () => setFailed(true))
    return () => URL.revokeObjectURL(url)
  }, [item.url, svg])
  if (failed) return <Unseen item={item} text="This browser can’t show this kind of picture." />
  return (
    <div className="viewer-center" data-large={large} onClick={() => setLarge(!large)}>
      {!ready && <div style={{ position: 'absolute' }}><Loading /></div>}
      {src && <img src={src} alt={item.name} style={{ opacity: ready ? 1 : 0 }} onLoad={() => setReady(true)} onError={() => setFailed(true)} />}
    </div>
  )
}

function Pdf({ url }: { url: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const measure = () => setWidth(Math.min(980, (box.current?.clientWidth ?? 600) - 24))
    measure()
    addEventListener('resize', measure)
    return () => removeEventListener('resize', measure)
  }, [])
  return <div ref={box} className="scroll" style={{ height: '100%' }}>{width > 0 && <PdfView url={url} width={width} />}</div>
}

function TextContent({ item, kind }: { item: ViewItem; kind: 'text' | 'code' | 'csv' | 'html' }) {
  const { data, error, refetch } = useQuery({
    queryKey: ['text', item.url],
    queryFn: async () => {
      const response = await fetch(item.url)
      if (!response.ok) throw new Error('This file could not be opened. Try again.')
      return new TextDecoder().decode(await response.arrayBuffer())
    },
  })
  if (error) return <Problem error={error} retry={() => void refetch()} />
  if (data === undefined) return <Loading />
  if (kind === 'html') return <div className="scroll" style={{ height: '100%', padding: '0 12px 12px' }}><iframe className="paper" title={item.name} sandbox={SANDBOX} srcDoc={withHead(data, policy('own') + (isPlain(data) ? `<style>${COLUMN}</style>` : ''))} style={{ height: '100%', maxWidth: 1000, margin: '0 auto' }} /></div>
  if (kind === 'csv') return <Table text={data} tabs={extensionOf(item.name) === 'tsv'} />
  return <pre className="viewer-text scroll" data-code={kind === 'code'}>{data}</pre>
}

function Table({ text, tabs }: { text: string; tabs: boolean }) {
  const { rows } = parseCsv(text, tabs)
  const [head = [], ...body] = rows
  return (
    <div className="scroll" style={{ height: '100%' }}>
      <table className="table" style={{ width: 'auto', minWidth: 'min(100%, 700px)', margin: '0 auto' }}>
        <thead><tr>{head.map((c, i) => <th key={i} style={{ background: '#000' }}>{c}</th>)}</tr></thead>
        <tbody>{body.slice(0, 1000).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
      {body.length > 1000 && <p className="list-foot">Showing the first 1,000 of {body.length.toLocaleString()} rows.</p>}
    </div>
  )
}
