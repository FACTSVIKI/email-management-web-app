import { create } from 'zustand'
import type { FileItem } from '@shared/types'
import { api, formOf, isAbort, messageOf, sendForm } from './api'
import { reloadFiles, spaceOf } from './storage'

/** Files on their way into storage. They keep going while the person moves around the app. */
export interface Upload { key: number; name: string; size: number; progress: number; state: 'waiting' | 'sending' | 'done' | 'failed'; error?: string }
export const useUploads = create<{ items: Upload[] }>(() => ({ items: [] }))
const AT_ONCE = 2
const work = new Map<number, { run: () => Promise<void>; cancel?: () => void }>()
let next = 1
const change = (key: number, values: Partial<Upload>) => useUploads.setState((s) => ({ items: s.items.map((i) => (i.key === key ? { ...i, ...values } : i)) }))

/** Puts files into a folder. Files from a dropped folder keep their place inside it. */
export function uploadTo(folder: string, files: Dropped[]) {
  const space = spaceOf(folder)
  const made = new Map<string, Promise<string>>([['', Promise.resolve(folder)]])
  const folderFor = (path: string[]): Promise<string> => {
    const key = path.join('/')
    let id = made.get(key)
    if (!id) made.set(key, (id = folderFor(path.slice(0, -1)).then(async (parent) => (await api.post<FileItem>('/files/folder', { space, folder: parent, name: path.at(-1) })).id)))
    return id
  }
  const added: Upload[] = files.map(({ file, path }) => {
    const key = next++
    work.set(key, {
      run: async () => {
        const target = await folderFor(path)
        const sending = sendForm<FileItem>('POST', '/files/upload', formOf({ space, folder: target, file }), (progress) => change(key, { progress }))
        work.get(key)!.cancel = sending.cancel
        await sending.done
      },
    })
    return { key, name: file.name, size: file.size, progress: 0, state: 'waiting' }
  })
  // A finished list makes room for the new one.
  useUploads.setState((s) => ({ items: [...(s.items.some((i) => i.state === 'waiting' || i.state === 'sending') ? s.items : []), ...added] }))
  pump()
}

function pump() {
  const { items } = useUploads.getState()
  const free = AT_ONCE - items.filter((i) => i.state === 'sending').length
  for (const item of items.filter((i) => i.state === 'waiting').slice(0, Math.max(0, free))) {
    change(item.key, { state: 'sending', error: undefined, progress: 0 })
    work.get(item.key)!.run().then(
      () => { work.delete(item.key); change(item.key, { state: 'done', progress: 1 }) },
      (error) => { if (!isAbort(error)) change(item.key, { state: 'failed', error: messageOf(error) }) },
    ).finally(() => { void reloadFiles(); pump() })
  }
}
export const retryUpload = (key: number) => { change(key, { state: 'waiting' }); pump() }
export function stopUpload(key: number) {
  work.get(key)?.cancel?.()
  work.delete(key)
  useUploads.setState((s) => ({ items: s.items.filter((i) => i.key !== key) }))
  pump()
}
export const clearUploads = () => useUploads.setState((s) => ({ items: s.items.filter((i) => i.state === 'waiting' || i.state === 'sending') }))

export interface Dropped { file: File; path: string[] }
export const asDropped = (files: File[]): Dropped[] => files.map((file) => ({ file, path: [] }))

/** Everything that was dropped, folders included. Must be called while the drop event is still being handled. */
export async function readDrop(data: DataTransfer): Promise<Dropped[]> {
  const entries = [...data.items].flatMap((i) => (i.kind === 'file' ? [i.webkitGetAsEntry()] : []))
  if (!entries.some((e) => e?.isDirectory)) return asDropped([...data.files])
  const out: Dropped[] = []
  const visit = async (entry: FileSystemEntry | null, path: string[]): Promise<void> => {
    if (entry?.isFile) return void out.push({ file: await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no)), path })
    if (!entry?.isDirectory) return
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no))
      if (!batch.length) break
      for (const child of batch) await visit(child, [...path, entry.name])
    }
  }
  for (const entry of entries) await visit(entry, [])
  return out.filter((d) => d.file.name !== '.DS_Store' && d.file.name !== 'Thumbs.db')
}
