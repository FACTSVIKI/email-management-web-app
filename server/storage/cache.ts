import type { Response } from 'express'
import { fileHeaders, remove } from '../lib/files.ts'
import type { LocalFile } from './types.ts'

/**
 * Files someone is looking at right now, kept on disk for a few minutes. A video or a long PDF is asked
 * for in many small pieces, and fetching the whole file from the mailbox for each would be very slow.
 */
const KEEP = 10 * 60_000
const MAX_BYTES = 1024 * 1024 * 1024
interface Entry { file: Promise<LocalFile>; size: number; usedAt: number }
const entries = new Map<string, Entry>()

async function drop(key: string) {
  const entry = entries.get(key)
  entries.delete(key)
  const file = await entry?.file.catch(() => null)
  if (file) await remove(file.path)
}

setInterval(() => {
  for (const [key, entry] of entries) if (Date.now() - entry.usedAt > KEEP) void drop(key)
}, 60_000).unref()

/** The key must name one version of one file, and only be used once access to it has been checked. */
export function recentFile(key: string, load: () => Promise<LocalFile>): Promise<LocalFile> {
  const known = entries.get(key)
  if (known) {
    known.usedAt = Date.now()
    return known.file
  }
  const entry: Entry = { file: load(), size: 0, usedAt: Date.now() }
  entries.set(key, entry)
  entry.file.then(
    (file) => {
      entry.size = file.size
      let total = [...entries.values()].reduce((sum, e) => sum + e.size, 0)
      for (const [other, e] of [...entries].sort((a, b) => a[1].usedAt - b[1].usedAt)) {
        if (total <= MAX_BYTES) break
        if (other === key) continue
        total -= e.size
        void drop(other)
      }
    },
    () => entries.delete(key),
  )
  return entry.file
}

/** Sends a file from disk, answering requests for part of it so media can be skipped through. */
export function sendLocal(res: Response, file: LocalFile, inline: boolean): Promise<void> {
  return new Promise((resolve) => {
    res.sendFile(file.path, { headers: fileHeaders(file.name, file.mime, inline), cacheControl: false, lastModified: false, etag: false, dotfiles: 'allow' }, (error) => {
      if (error && !res.headersSent) res.status(404).end()
      resolve()
    })
  })
}
