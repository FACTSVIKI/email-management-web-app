import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowClockwiseIcon, ArrowLeftIcon, CaretRightIcon, CopyIcon, DotsThreeVerticalIcon, DownloadSimpleIcon, EnvelopeSimpleIcon, FileDocIcon, FileTextIcon, FolderPlusIcon, FolderSimpleIcon, FoldersIcon, ListIcon, MagnifyingGlassIcon, PlusIcon, RowsIcon, SquaresFourIcon, TableIcon, TrashIcon, UploadSimpleIcon, XIcon } from '@phosphor-icons/react'
import type { FileItem, FilePage } from '@shared/types'
import { fromAddress, intoAddress } from '@/lib/address'
import { api } from '@/lib/api'
import { useBack } from '@/lib/back'
import { download, pickFiles } from '@/lib/files'
import { listDate, plural, size } from '@/lib/format'
import { useDebounced, useKeys, useLongPress, useNearby, usePhone } from '@/lib/hooks'
import { KIND_ICONS, kindOf } from '@/lib/kinds'
import { queries } from '@/lib/query'
import { useTitle } from '@/lib/site'
import { downloadUrl, rootOf, spaceName, spaceOf, thumbUrl, usualSpace, useSpaces } from '@/lib/storage'
import { asDropped, readDrop, uploadTo } from '@/lib/uploads'
import { Bones, Button, Check, Chips, Empty, IconButton, LinkButton, Notice, openMenu, Problem, SmallSelect, Spinner, toastError } from '@/ui'
import { useScene } from '@/shell/Envelope'
import { openDrawer, Panel, PanelHead } from '@/shell/Panel'
import { binFiles, copyFiles, emailFiles, fileMenu, folderPath, moveFiles, moveInto, newFile, newFolder, openFile, renameFile } from './actions'
import { FILE_TYPES } from './FilesNav'

const MOVE = 'application/x-nightpost-files'
const SORTS = [{ value: 'name', label: 'By name' }, { value: 'recent', label: 'Newest first' }, { value: 'size', label: 'Largest first' }]
const remembered = (key: string, start: string) => localStorage.getItem(key) ?? start

export default function Files() {
  const { space: spaceId, folder: folderId } = useParams()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const phone = usePhone()
  const spaces = useSpaces()
  const [look, setLook] = useState(() => remembered('files.look', 'grid'))
  const [sort, setSort] = useState(() => remembered('files.sort', 'name'))
  const [chosen, setChosen] = useState<Set<string>>(() => new Set())
  const [over, setOver] = useState<string | null>(null)
  const last = useRef<string | null>(null)
  const type = FILE_TYPES.find((t) => t.key === params.get('type'))
  const q = fromAddress(params.get('q'))
  const [text, setText] = useState(q)
  const typed = useDebounced(text.trim(), 300)
  useEffect(() => setText(q), [q])
  useEffect(() => {
    if (typed !== q) setParams((p) => { if (typed) p.set('q', intoAddress(typed)); else p.delete('q'); return p }, { replace: true })
    // Only what is typed starts a search; the address changing by itself does not.
  }, [typed])

  const space = spaces.data?.find((s) => s.id === spaceId) ?? usualSpace(spaces.data)
  const folder = space ? (folderId && spaceOf(folderId) === space.id ? folderId : rootOf(space.id)) : ''
  useScene({ tint: space?.color })
  const view = { space: space?.id, folder, q: q || undefined, type: type?.key, sort }
  const listKey = ['files', 'list', view]
  const page = useInfiniteQuery({
    queryKey: listKey, queryFn: ({ pageParam, signal }) => api.get<FilePage>('/files', { ...view, pageToken: pageParam }, signal),
    initialPageParam: null as string | null, getNextPageParam: (l) => l.nextPageToken, enabled: Boolean(space && !space.problem),
  })
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    try {
      await api.get('/files', { ...view, refresh: 1 })
      await queries.invalidateQueries({ queryKey: ['files'] })
    } catch (error) {
      toastError(error)
    }
    setRefreshing(false)
  }
  const items = useMemo(() => page.data?.pages.flatMap((p) => p.items) ?? [], [page.data])
  const trail = page.data?.pages[0]?.trail ?? []
  const here = trail.at(-1)
  const plain = !q && !type
  const title = q ? `“${q}”` : type ? type.label : trail.length > 1 ? here!.name : space ? spaceName(space) : 'Files'
  useTitle(title)
  useEffect(() => setChosen(new Set()), [folder, q, type?.key])
  const picked = items.filter((i) => chosen.has(i.id))
  const more = useNearby<HTMLDivElement>(() => page.hasNextPage && !page.isFetchingNextPage && void page.fetchNextPage(), page.hasNextPage)

  useBack(() => setText(''), phone && Boolean(q))
  useBack(() => clear(), phone && chosen.size > 0)

  const toggle = (item: FileItem, range = false) => {
    const next = new Set(chosen)
    const from = items.findIndex((i) => i.id === last.current)
    const to = items.indexOf(item)
    if (range && from >= 0) for (const i of items.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(i.id)
    else if (!next.delete(item.id)) next.add(item.id)
    last.current = item.id
    setChosen(next)
  }
  const clear = () => setChosen(new Set())
  const upload = () => void pickFiles({ multiple: true }).then((files) => files.length && uploadTo(folder, asDropped(files)))
  useKeys({
    Escape: clear,
    Delete: () => picked.length && void binFiles(picked).then((done) => done && clear()),
    F2: () => picked.length === 1 && void renameFile(picked[0]!),
    u: upload,
  })

  const open = (item: FileItem, e: MouseEvent) => {
    if (e.shiftKey || e.ctrlKey || e.metaKey || chosen.size) toggle(item, e.shiftKey)
    else openFile(item, items)
  }
  const menu = (item: FileItem, e: MouseEvent, at?: HTMLElement) => {
    e.preventDefault()
    e.stopPropagation()
    const several = chosen.size > 1 && chosen.has(item.id)
    openMenu(at ?? { x: e.clientX, y: e.clientY }, several ? groupMenu() : fileMenu(item, { all: items, select: () => toggle(item) }), { align: at ? 'end' : 'start', label: several ? 'Selected files' : item.name })
  }
  const plainFiles = picked.every((f) => !f.isFolder)
  const groupMenu = () => [
    plainFiles && { label: `Email ${plural(picked.length, 'file')}`, icon: <EnvelopeSimpleIcon size={18} />, onSelect: () => void emailFiles(picked).then(clear) },
    { label: 'Move', icon: <FolderSimpleIcon size={18} />, onSelect: () => void moveFiles(picked).then(clear) },
    plainFiles && { label: 'Copy', icon: <CopyIcon size={18} />, onSelect: () => void copyFiles(picked).then(clear) },
    plainFiles && { label: 'Download', icon: <DownloadSimpleIcon size={18} />, onSelect: downloadAll },
    { label: 'Delete', icon: <TrashIcon size={18} />, danger: true, onSelect: () => void binFiles(picked).then((done) => done && clear()) },
  ]
  const downloadAll = () => {
    picked.filter((f) => !f.isGoogleDoc).forEach((f, i) => setTimeout(() => download(downloadUrl(f), f.name), i * 400))
    clear()
  }
  const add = (e: MouseEvent<HTMLElement>) =>
    openMenu(e.currentTarget, [
      { label: 'Upload files', icon: <UploadSimpleIcon size={18} />, onSelect: upload },
      { label: 'New folder', icon: <FolderPlusIcon size={18} />, onSelect: () => void newFolder(folder) },
      'line',
      { label: 'Document', icon: <FileDocIcon size={18} />, onSelect: () => void newFile(folder, 'document') },
      { label: 'Table', icon: <TableIcon size={18} />, onSelect: () => void newFile(folder, 'table') },
      { label: 'Text file', icon: <FileTextIcon size={18} />, onSelect: () => void newFile(folder, 'text') },
    ], { align: 'end', label: 'Add' })

  /* Files from the computer land in the open folder, or in the folder they are dropped on. Items already here can be dragged into folders. */
  const kindOfDrag = (e: DragEvent) => (e.dataTransfer.types.includes(MOVE) ? 'move' : e.dataTransfer.types.includes('Files') ? 'upload' : null)
  const dragTo = (id: string) => ({
    onDragOver: (e: DragEvent) => {
      const kind = kindOfDrag(e)
      if (!kind || (kind === 'move' && id === folder)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = kind === 'move' ? 'move' : 'copy'
      if (over !== id) setOver(id)
    },
    onDrop: (e: DragEvent) => {
      const kind = kindOfDrag(e)
      setOver(null)
      if (!kind) return
      e.preventDefault()
      e.stopPropagation()
      if (kind === 'upload') void readDrop(e.dataTransfer).then((files) => files.length && uploadTo(id, files))
      else {
        const ids = JSON.parse(e.dataTransfer.getData(MOVE)) as string[]
        void moveInto(items.filter((i) => ids.includes(i.id)), id, items.find((i) => i.id === id)?.name ?? trail.find((t) => t.id === id)?.name ?? title).then(clear)
      }
    },
  })
  const drag = (item: FileItem) => ({
    draggable: !phone,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(MOVE, JSON.stringify(chosen.has(item.id) ? [...chosen] : [item.id]))
      e.dataTransfer.effectAllowed = 'move'
    },
  })
  const press = useLongPress((id: string) => { const item = items.find((i) => i.id === id); if (item) toggle(item) })

  if (spaces.error) return <Panel><PanelHead title="Files" /><Problem error={spaces.error} retry={() => void spaces.refetch()} /></Panel>
  if (spaces.data && !space)
    return (
      <Panel>
        <PanelHead title="Files" />
        <Empty icon={<FoldersIcon size={38} />} title="Your files live in your mailboxes" action={<LinkButton kind="main" to="/settings/mailboxes?add=1">Add a mailbox</LinkButton>}>
          Connect Gmail and your photos, PDFs and documents are kept in your own Gmail and Google Drive storage.
        </Empty>
      </Panel>
    )
  const tile = (item: FileItem) => {
    const Mark = KIND_ICONS[kindOf(item)]
    const on = chosen.has(item.id)
    const target = item.isFolder ? dragTo(item.id) : {}
    return (
      <motion.div
        layout={items.length < 80 ? 'position' : false} key={item.id} className={look === 'grid' ? (item.isFolder ? 'folder-tile' : 'tile') : 'file-row'} data-on={on} data-over={over === item.id} data-id={item.id}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }} onContextMenu={(e) => menu(item, e)}
      >
        <div className="file-hold" {...drag(item)} {...target} {...press(item.id)}>
          <button type="button" className="file-open" onClick={(e) => open(item, e)} aria-label={item.isFolder ? `Open folder ${item.name}` : `Open ${item.name}`} aria-pressed={chosen.size ? on : undefined}>
            <span className="file-face">{item.hasThumb ? <Thumb item={item} /> : <Mark size={item.isFolder || look === 'list' ? 25 : 44} weight={item.isFolder ? 'fill' : 'light'} />}</span>
            <span className="file-name">
              <span className="cut">{item.name}</span>
              {look === 'grid' && !item.isFolder && <span className="faint small cut">{item.isGoogleDoc ? 'Google Drive' : size(item.size)}</span>}
            </span>
            {look === 'list' && <><span className="faint small file-size">{item.isFolder ? '' : item.isGoogleDoc ? 'Google Drive' : size(item.size)}</span><span className="faint small file-date">{listDate(item.modifiedAt)}</span></>}
          </button>
          <span className="file-check"><Check checked={on} onChange={(_, e) => toggle(item, e.shiftKey)} label={`Select ${item.name}`} /></span>
          <IconButton className="file-more" label={`More for ${item.name}`} size="s" onClick={(e) => menu(item, e, e.currentTarget)}><DotsThreeVerticalIcon size={18} weight="bold" /></IconButton>
        </div>
      </motion.div>
    )
  }
  const folders = items.filter((i) => i.isFolder)
  const files = items.filter((i) => !i.isFolder)
  return (
    <Panel onDragLeave={(e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)} {...(space && !space.problem && plain ? dragTo(folder) : {})}>
      <AnimatePresence mode="wait" initial={false}>
        {chosen.size ? (
          <motion.header key="chosen" className="panel-head" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.13 }}>
            <IconButton label="Clear selection" keys="Esc" onClick={clear}><XIcon size={20} /></IconButton>
            <strong className="grow" style={{ fontSize: 17 }}>{chosen.size} selected</strong>
            {plainFiles && <Button size="s" icon={<EnvelopeSimpleIcon size={18} />} onClick={() => void emailFiles(picked).then(clear)}>Email</Button>}
            <IconButton label="Move" onClick={() => void moveFiles(picked).then(clear)}><FolderSimpleIcon size={20} /></IconButton>
            {!phone && plainFiles && <IconButton label="Copy" onClick={() => void copyFiles(picked).then(clear)}><CopyIcon size={20} /></IconButton>}
            {!phone && plainFiles && <IconButton label="Download" onClick={downloadAll}><DownloadSimpleIcon size={20} /></IconButton>}
            <IconButton label="Delete" keys="Delete" onClick={() => void binFiles(picked).then((done) => done && clear())}><TrashIcon size={20} /></IconButton>
          </motion.header>
        ) : (
          <motion.div key="usual" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.13 }}>
            <PanelHead
              title={
                <span className="row" style={{ gap: 7 }}>
                  {!phone && plain && trail.slice(0, -1).map((t, i) => (
                    <span key={t.id} className="row crumb" style={{ gap: 7 }} data-over={over === t.id} {...dragTo(t.id)}>
                      <Link to={i === 0 ? `/files/${space!.id}` : folderPath(t.id)} className="cut">{i === 0 ? spaceName(space!) : t.name}</Link>
                      <CaretRightIcon size={16} />
                    </span>
                  ))}
                  <span className="cut">{title}</span>
                </span>
              }
              lead={
                !plain ? <IconButton label="Back to all files" onClick={() => void navigate(`/files/${space?.id ?? ''}`)}><ArrowLeftIcon size={20} /></IconButton>
                : phone && trail.length > 1 ? <IconButton label="Up one folder" onClick={() => void navigate(trail.length > 2 ? folderPath(trail.at(-2)!.id) : `/files/${space!.id}`)}><ArrowLeftIcon size={20} /></IconButton>
                : <IconButton label="Menu" className="only-narrow" onClick={openDrawer}><ListIcon size={22} /></IconButton>
              }
            >
              <IconButton label="Check for changes" onClick={() => void refresh()} disabled={!space || Boolean(space.problem)}>{refreshing ? <Spinner size={18} /> : <ArrowClockwiseIcon size={20} />}</IconButton>
              {plain && !space?.problem && <Button kind="main" icon={<PlusIcon size={17} weight="bold" />} aria-haspopup="menu" onClick={add} disabled={!space}>Add</Button>}
            </PanelHead>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="files-tools">
        <div className="with-icon grow">
          <MagnifyingGlassIcon size={18} />
          <input className="input" data-search placeholder={space ? `Search ${spaceName(space)}` : 'Search files'} aria-label="Search files" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <SmallSelect label="Order" value={sort} options={SORTS} onChange={(v) => { setSort(v); localStorage.setItem('files.sort', v) }} />
        <IconButton label={look === 'grid' ? 'Show as a list' : 'Show as pictures'} onClick={() => { const next = look === 'grid' ? 'list' : 'grid'; setLook(next); localStorage.setItem('files.look', next) }}>{look === 'grid' ? <RowsIcon size={20} /> : <SquaresFourIcon size={20} />}</IconButton>
      </div>
      <Chips phone label="Kinds of files" current={`${space?.id} ${type?.key}`}>
        {(spaces.data?.length ?? 0) > 1 && spaces.data!.map((s) => <Link key={s.id} className="chip" to={`/files/${s.id}`} aria-current={s.id === space?.id && !type ? 'page' : undefined}><i className="dot" style={{ background: s.color }} />{spaceName(s)}</Link>)}
        {space && FILE_TYPES.map((t) => <Link key={t.key} className="chip" to={type?.key === t.key ? `/files/${space.id}` : `/files/${space.id}?type=${t.key}`} aria-current={type?.key === t.key ? 'page' : undefined}>{t.label}</Link>)}
      </Chips>
      <div className="scroll files-body" data-busy={page.isPlaceholderData}>
        {space?.problem ? (
          <div style={{ padding: '0 22px' }}><Notice tone="warn" action={<LinkButton size="s" to="/settings/mailboxes">Mailbox settings</LinkButton>}>{space.problem}</Notice></div>
        ) : page.isPending ? (
          <div style={{ padding: '0 22px' }}><Bones rows={4} height={96} gap={14} /></div>
        ) : page.error ? (
          <Problem error={page.error} retry={() => void page.refetch()} />
        ) : !items.length ? (
          plain ? (
            <Empty icon={<UploadSimpleIcon size={38} />} title={trail.length > 1 ? 'This folder is empty' : 'Nothing here yet'} action={<Button kind="main" icon={<UploadSimpleIcon size={18} />} onClick={upload}>Upload files</Button>}>
              Drop files or folders anywhere on this page. They are kept in the storage of {space!.email}.
            </Empty>
          ) : (
            <Empty icon={<MagnifyingGlassIcon size={36} />} title={q ? 'No file has that name' : `No ${type!.label.toLowerCase()} here`} action={<Button onClick={() => void navigate(`/files/${space!.id}`)}>Show all files</Button>} />
          )
        ) : look === 'grid' ? (
          <>
            {folders.length > 0 && <div className="folder-tiles">{folders.map(tile)}</div>}
            {files.length > 0 && <div className="tiles">{files.map(tile)}</div>}
          </>
        ) : (
          <div className="file-rows">{items.map(tile)}</div>
        )}
        {page.hasNextPage && <div ref={more} className="list-foot"><Spinner /></div>}
      </div>
      <AnimatePresence>
        {over === folder && (
          <motion.div className="drop-note" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }}>
            <span><UploadSimpleIcon size={30} />Drop to upload to {title}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </Panel>
  )
}

function Thumb({ item }: { item: FileItem }) {
  const [failed, setFailed] = useState(false)
  const Mark = KIND_ICONS[kindOf(item)]
  return failed ? <Mark size={44} weight="light" /> : <img src={thumbUrl(item)} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />
}
