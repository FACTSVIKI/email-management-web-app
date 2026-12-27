import { useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { create } from 'zustand'
import { CaretRightIcon, FolderIcon, FolderPlusIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'
import type { FileItem, FilePage } from '@shared/types'
import { api, messageOf } from '@/lib/api'
import { listDate, plural, size } from '@/lib/format'
import { useDebounced } from '@/lib/hooks'
import { KIND_ICONS, kindOf } from '@/lib/kinds'
import { nav } from '@/lib/nav'
import { reloadFiles, rootOf, spaceName, spaceOf, thumbUrl, usualSpace, useSpaces } from '@/lib/storage'
import { askFor, Bones, Button, Check, dismissToast, Empty, LinkButton, Modal, Problem, SelectField, Spinner, toast } from '@/ui'

/** A place in someone's storage, or files from it. */
export interface PickedPlace { space: string; folder: string; name: string }
type Request =
  | { mode: 'place'; title: string; action: string; start?: string; not?: string[]; answer: (place: PickedPlace | null) => void }
  | { mode: 'files'; title: string; action: string; many: boolean; accept?: (file: FileItem) => boolean; answer: (files: FileItem[] | null) => void }
const usePicker = create<{ request: Request | null; key: number }>(() => ({ request: null, key: 0 }))
const ask = (request: Request) => usePicker.setState((s) => ({ request, key: s.key + 1 }))

export const pickPlace = (options: { title: string; action: string; start?: string; not?: string[] }) => new Promise<PickedPlace | null>((answer) => ask({ mode: 'place', ...options, answer }))
export const pickStored = (options: { title?: string; action?: string; many?: boolean; accept?: (file: FileItem) => boolean } = {}) =>
  new Promise<FileItem[] | null>((answer) => ask({ mode: 'files', title: options.title ?? 'Choose from Files', action: options.action ?? 'Attach', many: options.many ?? true, accept: options.accept, answer }))

/** Asks where to, then puts the files there one after another. */
export async function saveToFiles(files: { name: string; run: (space: string, folder: string) => Promise<unknown> }[]) {
  const place = await pickPlace({ title: files.length === 1 ? 'Save to Files' : `Save ${plural(files.length, 'file')}`, action: 'Save here' })
  if (!place) return
  const working = toast(files.length === 1 ? `Saving ${files[0]!.name}…` : `Saving ${plural(files.length, 'file')}…`, { busy: true, duration: Infinity })
  const failed: string[] = []
  let reason = ''
  for (const file of files) {
    try {
      await file.run(place.space, place.folder)
    } catch (error) {
      failed.push(file.name)
      reason = messageOf(error)
    }
  }
  dismissToast(working)
  void reloadFiles()
  if (failed.length) toast(`${failed.length === 1 ? failed[0] : plural(failed.length, 'file')} could not be saved. ${reason}`, { tone: 'bad' })
  else toast(`Saved to ${place.name}.`, { tone: 'good', action: { label: 'Show', run: () => nav.go(`/files/${place.space}/${encodeURIComponent(place.folder)}`) } })
}

export function StoragePicker() {
  const { request, key } = usePicker()
  const close = () => {
    request?.answer(null)
    usePicker.setState({ request: null })
  }
  return <Modal open={request !== null} onClose={close} title={request?.title ?? ''} width={580}>{request && <Picker key={key} request={request} close={close} />}</Modal>
}

const lastSpace = () => localStorage.getItem('lastSpace') ?? ''

function Picker({ request, close }: { request: Request; close: () => void }) {
  const spaces = useSpaces()
  const [chosenSpace, setSpace] = useState(() => (request.mode === 'place' && request.start ? spaceOf(request.start) : lastSpace()))
  const [folder, setFolder] = useState(() => (request.mode === 'place' && request.start ? request.start : ''))
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<Map<string, FileItem>>(() => new Map())
  const settled = useDebounced(q.trim())
  const usable = spaces.data?.filter((s) => !s.problem) ?? []
  const space = usable.find((s) => s.id === chosenSpace) ?? usualSpace(usable)
  const here = space && folder && spaceOf(folder) === space.id ? folder : space ? rootOf(space.id) : ''
  const view = { space: space?.id, folder: here, q: request.mode === 'files' ? settled || undefined : undefined, sort: 'name' }
  const page = useInfiniteQuery({
    queryKey: ['files', 'list', view],
    queryFn: ({ pageParam, signal }) => api.get<FilePage>('/files', { ...view, pageToken: pageParam }, signal),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextPageToken, enabled: Boolean(space),
  })
  if (spaces.isPending) return <Bones rows={5} />
  if (spaces.error) return <Problem error={spaces.error} retry={() => void spaces.refetch()} />
  if (!space)
    return (
      <Empty icon={<FolderIcon size={36} />} title="No storage yet" action={<LinkButton to="/settings/mailboxes?add=1" kind="main" onClick={close}>Add a mailbox</LinkButton>}>
        Files are kept in the storage of your mailboxes. {spaces.data.length ? spaces.data[0]!.problem : 'Connect one first.'}
      </Empty>
    )
  const trail = page.data?.pages[0]?.trail ?? []
  const items = page.data?.pages.flatMap((p) => p.items) ?? []
  const shown = items.filter((i) => i.isFolder || request.mode === 'files')
  const at = trail.at(-1)
  const go = (id: string) => { setFolder(id); setQ('') }
  const finish = () => {
    localStorage.setItem('lastSpace', space.id)
    if (request.mode === 'place') request.answer({ space: space.id, folder: here, name: at && trail.length > 1 ? at.name : spaceName(space) })
    else request.answer([...picked.values()])
    usePicker.setState({ request: null })
  }
  const toggle = (item: FileItem) => {
    const next = new Map(request.mode === 'files' && request.many ? picked : [])
    if (picked.has(item.id)) next.delete(item.id)
    else next.set(item.id, item)
    setPicked(next)
  }
  const newFolder = () =>
    askFor({
      title: 'New folder', action: 'Create', input: { label: 'Name' },
      run: async (name) => {
        const made = await api.post<FileItem>('/files/folder', { space: space.id, folder: here, name })
        void reloadFiles()
        go(made.id)
      },
    })
  return (
    <div className="form" style={{ gap: 12 }}>
      {usable.length > 1 && <SelectField label="Storage" value={space.id} onChange={(id) => { setSpace(id); setFolder(''); setQ('') }} options={usable.map((s) => ({ value: s.id, label: `${spaceName(s)}, ${s.email}` }))} />}
      {request.mode === 'files' && (
        <div className="with-icon">
          <MagnifyingGlassIcon size={18} />
          <input className="input" placeholder="Search files" aria-label="Search files" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}
      <nav className="row wrap crumbs" aria-label="Folder">
        {trail.map((t, i) => (
          <span key={t.id} className="row" style={{ gap: 4 }}>
            {i > 0 && <CaretRightIcon size={12} />}
            <button type="button" className="link" onClick={() => go(t.id)} aria-current={i === trail.length - 1 ? 'location' : undefined}>{i === 0 ? spaceName(space) : t.name}</button>
          </span>
        ))}
      </nav>
      <div className="picker scroll">
        {page.isPending ? (
          <div style={{ padding: 12 }}><Bones rows={5} /></div>
        ) : page.error ? (
          <Problem error={page.error} retry={() => void page.refetch()} />
        ) : !shown.length ? (
          <Empty title={settled ? 'Nothing found' : request.mode === 'place' ? 'No folders in here' : 'This folder is empty'} />
        ) : (
          shown.map((item) => {
            const Mark = KIND_ICONS[kindOf(item)]
            const off = request.mode === 'place' ? request.not?.includes(item.id) : !item.isFolder && request.accept && !request.accept(item)
            return (
              <div key={item.id} className="menu-item" aria-disabled={off} style={off ? { opacity: 0.4, pointerEvents: 'none' } : undefined}>
                {!item.isFolder && <Check checked={picked.has(item.id)} onChange={() => toggle(item)} label={`Choose ${item.name}`} />}
                <button type="button" className="row grow" style={{ gap: 11 }} onClick={() => (item.isFolder ? go(item.id) : toggle(item))}>
                  <span className="picker-mark">{item.hasThumb ? <img src={thumbUrl(item)} alt="" loading="lazy" /> : <Mark size={22} weight={item.isFolder ? 'fill' : 'regular'} />}</span>
                  <span className="cut grow">{item.name}</span>
                  <span className="faint small">{item.isFolder ? '' : `${item.isGoogleDoc ? 'Google Drive' : size(item.size)}, ${listDate(item.modifiedAt)}`}</span>
                  {item.isFolder && <CaretRightIcon size={15} />}
                </button>
              </div>
            )
          })
        )}
        {page.hasNextPage && <div className="list-foot"><Button size="s" onClick={() => void page.fetchNextPage()}>{page.isFetchingNextPage ? <Spinner /> : 'Show more'}</Button></div>}
      </div>
      <div className="row wrap">
        {request.mode === 'place' && <Button kind="quiet" icon={<FolderPlusIcon size={18} />} onClick={() => void newFolder()}>New folder</Button>}
        <span className="grow" />
        <Button kind="quiet" onClick={close}>Cancel</Button>
        <Button kind="main" onClick={finish} disabled={request.mode === 'files' ? !picked.size : page.isPending || Boolean(page.error)}>{request.mode === 'files' && picked.size > 1 ? `${request.action} ${picked.size}` : request.action}</Button>
      </div>
    </div>
  )
}
