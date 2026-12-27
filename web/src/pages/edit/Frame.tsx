import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowClockwiseIcon, ArrowCounterClockwiseIcon, ArrowLeftIcon, CaretDownIcon, CopyIcon, DownloadSimpleIcon, EnvelopeSimpleIcon } from '@phosphor-icons/react'
import type { FileItem } from '@shared/types'
import { formOf, messageOf, sendForm, withParams } from '@/lib/api'
import { downloadBlob } from '@/lib/files'
import { useEvent, usePhone } from '@/lib/hooks'
import { nav } from '@/lib/nav'
import { queries } from '@/lib/query'
import { askFor, Button, IconButton, openMenu, toast } from '@/ui'
import { pickPlace } from '@/parts/PlacePicker'
import { useUnsaved } from '@/parts/unsaved'
import { copyName, emailFiles, folderPath } from '@/pages/files/actions'

/** What an editor hands over to be saved. */
export interface Saved { blob: Blob; /** When the format had to change, for example GIF to PNG. */ name?: string }

/** Steps back and forward through whole states, which are never changed in place. */
export function useHistory<T>(start: T) {
  const [stack, setStack] = useState<{ states: T[]; at: number }>({ states: [start], at: 0 })
  const merging = useRef<string | null>(null)
  const now = stack.states[stack.at]!
  return {
    now,
    /** Changes with the same label in a row, such as moving one slider, count as a single step. */
    push: (change: T | ((now: T) => T), label: string | null = null) => {
      const merge = label !== null && merging.current === label
      merging.current = label
      setStack((s) => {
        const next = typeof change === 'function' ? (change as (now: T) => T)(s.states[s.at]!) : change
        return merge && s.at > 0 ? { states: [...s.states.slice(0, s.at), next], at: s.at } : { states: [...s.states.slice(Math.max(0, s.at - 98), s.at + 1), next], at: Math.min(s.at + 1, 99) }
      })
    },
    settle: () => { merging.current = null },
    undo: () => { merging.current = null; setStack((s) => ({ ...s, at: Math.max(0, s.at - 1) })) },
    redo: () => { merging.current = null; setStack((s) => ({ ...s, at: Math.min(s.states.length - 1, s.at + 1) })) },
    canUndo: stack.at > 0,
    canRedo: stack.at < stack.states.length - 1,
  }
}

interface FrameProps {
  file: FileItem
  leave: () => void
  /** Something to compare: a new value means there is something new to save. */
  version: unknown
  make: () => Promise<Saved>
  undo?: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean }
  /** Saving over the original is not possible, only a copy. */
  copyOnly?: string
  extra?: ReactNode
  children: ReactNode
}

/** The bar on top of every editor: back, undo, and all the ways to save. */
export function Frame({ file, leave, version, make, undo, copyOnly, extra, children }: FrameProps) {
  const phone = usePhone()
  const [name, setName] = useState(file.name)
  const [saved, setSaved] = useState(version)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const dirty = saved !== version
  const free = useUnsaved(dirty, name)

  const run = async <R,>(work: (made: Saved, at: unknown) => Promise<R>): Promise<R | null> => {
    if (busy) return null
    setBusy(true)
    setProblem('')
    try {
      return await work(await make(), version)
    } catch (error) {
      setProblem(messageOf(error))
      return null
    } finally {
      setBusy(false)
    }
  }
  /** Gives back the file as it is now stored, or nothing if that did not work out. */
  const save = useEvent(async (): Promise<FileItem | null> => {
    if (copyOnly) return copy()
    if (!dirty) return file
    return run(async ({ blob }, at) => {
      const next = await sendForm<FileItem>('PUT', withParams('/files/content', { id: file.id }), formOf({ file: new File([blob], file.name, { type: blob.type }) })).done
      setSaved(at)
      setName(next.name)
      void reloadLists()
      toast('Saved.', { tone: 'good' })
      return next
    })
  })
  const copy = () =>
    run(async (made, at) => {
      const place = await pickPlace({ title: 'Save a copy', action: 'Save here', start: file.parentId ?? undefined })
      if (!place) return null
      let stored: FileItem | null = null
      await askFor({
        title: 'Save a copy', action: 'Save', input: { label: 'Name', value: made.name ?? copyName(name), select: 'name' },
        run: async (as) => {
          const next = await sendForm<FileItem>('POST', '/files/upload', formOf({ space: place.space, folder: place.folder, file: new File([made.blob], as, { type: made.blob.type }) })).done
          stored = next
          setSaved(at)
          void reloadLists()
          toast(`${next.name} saved.`, { tone: 'good', action: { label: 'Show', run: () => { free.current = true; nav.go(folderPath(place.folder)) } } })
        },
      })
      return stored as FileItem | null
    })
  const email = async () => {
    const stored = dirty ? await save() : file
    if (!stored) return
    free.current = true
    leave()
    void emailFiles([stored])
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const what = e.key.toLowerCase()
      if (what === 's') { e.preventDefault(); void save() }
      if (!undo || (e.target as HTMLElement).closest?.('input,textarea,.cm-editor,[role=dialog]')) return
      if (what === 'z' && !e.shiftKey) { e.preventDefault(); undo.undo() }
      if (what === 'y' || (what === 'z' && e.shiftKey)) { e.preventDefault(); undo.redo() }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  return (
    <>
      <header className="editor-head">
        <IconButton label="Back" onClick={leave}><ArrowLeftIcon size={21} /></IconButton>
        <div className="col grow">
          <strong className="cut">{name}</strong>
          <span className="small cut" role="status" style={{ color: problem ? 'var(--bad)' : 'var(--ink-3)' }}>{problem || (busy ? 'Saving…' : dirty ? 'Not saved yet' : copyOnly ?? 'All changes saved')}</span>
        </div>
        {extra}
        {undo && (
          <>
            <IconButton label="Undo" keys="Ctrl Z" disabled={!undo.canUndo} onClick={undo.undo}><ArrowCounterClockwiseIcon size={20} /></IconButton>
            <IconButton label="Redo" keys="Ctrl Y" disabled={!undo.canRedo} onClick={undo.redo}><ArrowClockwiseIcon size={20} /></IconButton>
          </>
        )}
        {!phone && <Button kind="quiet" icon={<EnvelopeSimpleIcon size={18} />} onClick={() => void email()} disabled={busy}>Email</Button>}
        <div className="split-btn">
          <Button kind="main" busy={busy} disabled={!dirty && !copyOnly} onClick={() => void save()}>{copyOnly ? 'Save a copy' : 'Save'}</Button>
          <button
            type="button" className="btn" data-kind="main" aria-label="More ways to save" aria-haspopup="menu" disabled={busy}
            onClick={(e) => openMenu(e.currentTarget, [
              { label: 'Save a copy', icon: <CopyIcon size={18} />, onSelect: () => void copy() },
              { label: 'Download', icon: <DownloadSimpleIcon size={18} />, onSelect: () => void run(async (made) => downloadBlob(made.blob, made.name ?? name)) },
              { label: 'Email it', icon: <EnvelopeSimpleIcon size={18} />, onSelect: () => void email() },
            ], { align: 'end', label: 'More ways to save' })}
          >
            <CaretDownIcon size={15} weight="bold" />
          </button>
        </div>
      </header>
      {children}
    </>
  )
}

/** Refreshes the lists, but not the file being edited, whose editor would start over. */
function reloadLists() {
  void queries.invalidateQueries({ queryKey: ['text'] })
  return Promise.all([queries.invalidateQueries({ queryKey: ['files', 'list'] }), queries.invalidateQueries({ queryKey: ['files', 'spaces'] })])
}

/** Reads the file as text, remembering how it was written so that it is saved the same way. */
export async function readText(url: string): Promise<{ text: string; bom: boolean; newline: string }> {
  const response = await fetch(url)
  if (!response.ok) throw new Error('This file could not be opened. Try again.')
  const bytes = new Uint8Array(await response.arrayBuffer())
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    // Older Windows programs still write this encoding. The file is saved as UTF-8 afterwards.
    text = new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'windows-1252').decode(bytes)
  }
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  return { text: text.replace(/\r\n/g, '\n'), bom, newline }
}
export const writeText = (text: string, how: { bom: boolean; newline: string }, type: string) => new Blob([(how.bom ? '\ufeff' : '') + (how.newline === '\n' ? text : text.replace(/\n/g, how.newline)) || '\n'], { type })
