import fs from 'node:fs'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import { db } from '../db/index.ts'
import type { Upload } from '../../shared/types.ts'
import { badRequest, notFound } from './errors.ts'
import { dirs, inside, mimeFor, remove, safeName } from './files.ts'
import { randomBytes } from './random.ts'
import { settings } from './settings.ts'

/** Files on their way into a message. They wait on disk until it is sent or its draft is deleted. */
export interface UploadRow extends Upload { user_id: number }

const newId = () => randomBytes(18).toString('base64url').replace(/[-_]/g, 'x')
export const uploadPath = (id: string) => inside(dirs.uploads, id)
export const maxAttachment = () => settings().limits.attachmentMb * 1024 * 1024

export async function saveUpload(userId: number, input: { name: string; mime?: string | null }, source: { path: string } | { data: Buffer } | { stream: Readable }): Promise<Upload> {
  const id = newId()
  const target = uploadPath(id)
  if ('path' in source) await fs.promises.rename(source.path, target).catch(async () => {
    await fs.promises.copyFile(source.path, target)
    await remove(source.path)
  })
  else if ('data' in source) await fs.promises.writeFile(target, source.data, { mode: 0o600 })
  else await pipeline(source.stream, fs.createWriteStream(target, { mode: 0o600 }))
  const { size } = await fs.promises.stat(target)
  if (size > maxAttachment()) {
    await remove(target)
    throw badRequest(`${input.name} is larger than the ${settings().limits.attachmentMb} MB allowed for attachments.`)
  }
  const name = safeName(input.name)
  const upload: Upload = { id, name, mime: mimeFor(name, input.mime), size }
  await db.insert('uploads', { ...upload, user_id: userId })
  return upload
}

export async function getUpload(userId: number, id: string): Promise<Upload> {
  const row = await db.one<Upload>('SELECT id, name, mime, size FROM uploads WHERE id = ? AND user_id = ?', [id, userId])
  if (!row) throw notFound('That attachment')
  return row
}

export async function getUploads(userId: number, ids: string[]): Promise<Upload[]> {
  if (!ids.length) return []
  const rows = await db.rows<Upload>('SELECT id, name, mime, size FROM uploads WHERE id IN (?) AND user_id = ?', [ids, userId])
  return ids.map((id) => rows.find((r) => r.id === id)).filter((r): r is Upload => Boolean(r))
}

export async function deleteUploads(userId: number, ids: string[]): Promise<void> {
  if (!ids.length) return
  const rows = await db.rows<{ id: string }>('SELECT id FROM uploads WHERE id IN (?) AND user_id = ?', [ids, userId])
  for (const row of rows) await remove(uploadPath(row.id))
  if (rows.length) await db.run('DELETE FROM uploads WHERE id IN (?)', [rows.map((r) => r.id)])
}
