import { ArrowSquareOutIcon, CheckCircleIcon, CopyIcon, DownloadSimpleIcon, EnvelopeSimpleIcon, FolderOpenIcon, FolderSimpleIcon, LinkIcon, PencilSimpleIcon, TextTIcon, TrashIcon } from '@phosphor-icons/react'
import type { FileItem, Upload } from '@shared/types'
import { api, ApiError, formOf, sendForm } from '@/lib/api'
import { write } from '@/lib/compose'
import { copyText, download } from '@/lib/files'
import { escapeHtml, plural } from '@/lib/format'
import { canEdit, KIND_NAMES, kindOf } from '@/lib/kinds'
import { nav } from '@/lib/nav'
import { contentUrl, downloadUrl, reloadFiles, spaceOf } from '@/lib/storage'
import { askFor, confirmAction, dismissToast, toast, toastError, type MenuEntry } from '@/ui'
import { pickPlace } from '@/parts/PlacePicker'
import { openViewer, type ViewItem } from '@/parts/Viewer'

export const folderPath = (folder: string) => `/files/${spaceOf(folder)}/${encodeURIComponent(folder)}`
export const editPath = (id: string) => `/edit/${encodeURIComponent(id)}`
export const onDrive = (id: string) => id.startsWith('d')
const many = (files: FileItem[]) => (files.length === 1 ? files[0]!.name : plural(files.length, 'item'))

const asView = (file: FileItem): ViewItem => ({
  key: file.id, name: file.name, mime: file.mime, size: file.size, url: contentUrl(file), download: downloadUrl(file),
  edit: canEdit(kindOf(file)) ? () => nav.go(editPath(file.id)) : undefined,
  link: file.webLink && ['document', 'sheet', 'slides'].includes(kindOf(file)) ? { label: 'Open in Google Drive', href: file.webLink } : undefined,
  menu: fileMenu(file).filter((e) => e && !(typeof e === 'object' && 'label' in e && ['Open', 'Edit', 'Download'].includes(e.label as string))),
})

export function openFile(file: FileItem, all: FileItem[] = [file]) {
  if (file.isFolder) return nav.go(folderPath(file.id))
  if (file.isGoogleDoc && file.webLink) return void window.open(file.webLink, '_blank', 'noopener')
  const files = all.filter((f) => !f.isFolder && !f.isGoogleDoc)
  openViewer(files.map(asView), files.findIndex((f) => f.id === file.id))
}

export function renameFile(file: FileItem) {
  return askFor({
    title: `Rename ${KIND_NAMES[kindOf(file)].toLowerCase() === 'pdf' ? 'PDF' : KIND_NAMES[kindOf(file)].toLowerCase()}`, action: 'Rename', input: { label: 'Name', value: file.name, select: 'name' },
    run: async (name) => {
      if (name !== file.name) await api.patch('/files', { id: file.id, name })
      await reloadFiles()
    },
  })
}

/** Within one storage a file is moved. Between two it is copied first and then binned in the old place. */
export async function moveInto(files: FileItem[], folder: string, name: string) {
  const items = files.filter((f) => f.id !== folder && f.parentId !== folder)
  if (!items.length) return
  const space = spaceOf(folder)
  const working = items.length > 2 || space !== spaceOf(items[0]!.id) ? toast(`Moving ${many(items)}…`, { busy: true, duration: Infinity }) : null
  let moved = 0
  try {
    for (const file of items) {
      if (spaceOf(file.id) === space) await api.patch('/files', { id: file.id, folder })
      else {
        await api.post('/files/copy', { id: file.id, space, folder })
        await api.post('/files/trash', { ids: [file.id] })
      }
      moved++
    }
    toast(`Moved to ${name}.`, { tone: 'good', action: { label: 'Show', run: () => nav.go(folderPath(folder)) } })
  } catch (error) {
    toastError(error)
    if (moved) toast(`${plural(moved, 'item')} moved before that.`)
  } finally {
    if (working !== null) dismissToast(working)
    void reloadFiles()
  }
}
export async function moveFiles(files: FileItem[]) {
  const place = await pickPlace({ title: `Move ${many(files)}`, action: 'Move here', start: files[0]!.parentId ?? undefined, not: files.map((f) => f.id) })
  if (place) await moveInto(files, place.folder, place.name)
}

export async function copyFiles(files: FileItem[]) {
  const place = await pickPlace({ title: `Copy ${many(files)}`, action: 'Copy here', start: files[0]!.parentId ?? undefined })
  if (!place) return
  const working = toast(`Copying ${many(files)}…`, { busy: true, duration: Infinity })
  try {
    for (const file of files) await api.post('/files/copy', { id: file.id, space: place.space, folder: place.folder, ...(file.parentId === place.folder ? { name: copyName(file.name) } : {}) })
    toast(`Copied to ${place.name}.`, { tone: 'good', action: { label: 'Show', run: () => nav.go(folderPath(place.folder)) } })
  } catch (error) {
    toastError(error)
  } finally {
    dismissToast(working)
    void reloadFiles()
  }
}
export const copyName = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? `${name.slice(0, dot)} copy${name.slice(dot)}` : `${name} copy`
}

export async function binFiles(files: FileItem[]): Promise<boolean> {
  const drive = onDrive(files[0]!.id)
  const done = await confirmAction({
    title: `Delete ${many(files)}?`, action: 'Delete', danger: true,
    body: drive ? 'It goes to the bin in Google Drive, where you can get it back for 30 days.' : 'It goes to your mailbox’s bin, which your provider empties after a while.',
    run: async () => {
      await api.post('/files/trash', { ids: files.map((f) => f.id) })
      await reloadFiles()
    },
  })
  if (done) toast(`${many(files)} deleted.`)
  return done
}

/** Opens a new message with the files attached. Large ones from Drive go as a link. */
export async function emailFiles(files: FileItem[]) {
  const working = toast(`Attaching ${many(files)}…`, { busy: true, duration: Infinity })
  const attachments: Upload[] = []
  const links: string[] = []
  try {
    for (const file of files) {
      try {
        if (file.isGoogleDoc) throw new ApiError(413, 'google', '', { tooLarge: true })
        attachments.push(await api.post<Upload>('/uploads/from', { file: file.id }))
      } catch (error) {
        if (!(error instanceof ApiError && error.extra.tooLarge && onDrive(file.id))) throw error
        dismissToast(working)
        const agreed = await confirmAction({ title: `Send ${file.name} as a link?`, body: `${file.isGoogleDoc ? 'It lives in Google’s own editor.' : 'It’s too large to attach.'} Anyone who has the link can open it.`, action: 'Send link' })
        if (agreed) links.push(`<p><a href="${escapeHtml((await api.post<{ url: string }>('/files/share-link', { id: file.id })).url)}">${escapeHtml(file.name)}</a></p>`)
      }
    }
    if (attachments.length || links.length) write({ attachments, html: links.join(''), subject: files.length === 1 ? files[0]!.name.replace(/\.\w{1,5}$/, '') : '' })
  } catch (error) {
    toastError(error)
  } finally {
    dismissToast(working)
  }
}

export async function shareLink(file: FileItem) {
  const agreed = await confirmAction({ title: `Create a link to ${file.name}?`, body: 'Anyone who has the link can open it, without signing in. You can end this in Google Drive.', action: 'Create link' })
  if (!agreed) return
  try {
    const { url } = await api.post<{ url: string }>('/files/share-link', { id: file.id })
    if (await copyText(url)) toast('Link copied.', { tone: 'good' })
    else await askFor({ title: 'Your link', action: 'Done', input: { label: 'Copy this', value: url } })
  } catch (error) {
    toastError(error)
  }
}

/** Starts an empty file and opens it in its editor. */
export async function newFile(folder: string, kind: 'document' | 'text' | 'table') {
  const start = { document: ['Document.html', '<!DOCTYPE html>\n<html>\n<head><meta charset="utf-8"><title>Document</title>\n<style>body { max-width: 760px; margin: 0 auto; padding: 56px 48px; font: 16px/1.6 Arial, Helvetica, sans-serif; color: #1d1d1f; }</style></head>\n<body>\n<p><br></p>\n</body>\n</html>\n', 'text/html'], text: ['Notes.txt', '', 'text/plain'], table: ['Table.csv', '\ufeffColumn 1,Column 2,Column 3\n,,\n,,\n,,\n', 'text/csv'] }[kind] as [string, string, string]
  const extension = start[0].slice(start[0].lastIndexOf('.'))
  await askFor({
    title: { document: 'New document', text: 'New text file', table: 'New table' }[kind], action: 'Create', input: { label: 'Name', value: start[0], select: 'name' },
    run: async (typed) => {
      const name = /\.\w{1,8}$/.test(typed) ? typed : typed + extension
      // Mailboxes and Drive both refuse nothing, but an empty upload counts as a mistake, so text files start with a line break.
      const made = await sendForm<FileItem>('POST', '/files/upload', formOf({ space: spaceOf(folder), folder, file: new File([start[1] || '\n'], name, { type: start[2] }) })).done
      void reloadFiles()
      nav.go(editPath(made.id))
    },
  })
}

export const newFolder = (folder: string) =>
  askFor({ title: 'New folder', action: 'Create', input: { label: 'Name' }, run: async (name) => { await api.post('/files/folder', { space: spaceOf(folder), folder, name }); await reloadFiles() } })

export function fileMenu(file: FileItem, more: { all?: FileItem[]; select?: () => void } = {}): MenuEntry[] {
  const kind = kindOf(file)
  return [
    file.isFolder ? { label: 'Open', icon: <FolderOpenIcon size={18} />, onSelect: () => openFile(file) } : { label: 'Open', icon: <FolderOpenIcon size={18} />, onSelect: () => openFile(file, more.all) },
    !file.isFolder && canEdit(kind) && { label: 'Edit', icon: <PencilSimpleIcon size={18} />, onSelect: () => nav.go(editPath(file.id)) },
    !file.isFolder && file.webLink && { label: 'Open in Google Drive', icon: <ArrowSquareOutIcon size={18} />, href: file.webLink },
    'line',
    !file.isFolder && { label: 'Email it', icon: <EnvelopeSimpleIcon size={18} />, onSelect: () => void emailFiles([file]) },
    onDrive(file.id) && { label: 'Copy a link', icon: <LinkIcon size={18} />, onSelect: () => void shareLink(file) },
    !file.isFolder && !file.isGoogleDoc && { label: 'Download', icon: <DownloadSimpleIcon size={18} />, onSelect: () => download(downloadUrl(file), file.name) },
    'line',
    more.select && { label: 'Select', icon: <CheckCircleIcon size={18} />, onSelect: more.select },
    { label: 'Rename', icon: <TextTIcon size={18} />, onSelect: () => void renameFile(file) },
    { label: 'Move', icon: <FolderSimpleIcon size={18} />, onSelect: () => void moveFiles([file]) },
    !file.isFolder && !file.isGoogleDoc && { label: 'Make a copy', icon: <CopyIcon size={18} />, onSelect: () => void copyFiles([file]) },
    { label: 'Delete', icon: <TrashIcon size={18} />, danger: true, onSelect: () => void binFiles([file]) },
  ]
}
