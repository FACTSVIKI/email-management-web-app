import fs from 'node:fs'
import path from 'node:path'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import type { FileItem, FilePage, StorageSpace } from '../../shared/types.ts'
import { randomToken } from '../lib/crypto.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { dirs, remove } from '../lib/files.ts'
import { settings } from '../lib/settings.ts'
import { getAccount, listAccounts, toAccount, type AccountRow } from '../mail/accounts.ts'
import { DriveStore } from './drive.ts'
import { MailboxStore } from './mailbox.ts'
import type { LocalFile, Store } from './types.ts'

/** `d12` is the Google Drive of mailbox 12, `m12` the files kept inside that mailbox. */
function parseSpace(id: string): { kind: 'd' | 'm'; accountId: number } {
  const match = id.match(/^([dm])(\d+)$/)
  if (!match) throw notFound('That storage')
  return { kind: match[1] as 'd' | 'm', accountId: Number(match[2]) }
}

const storeFor = (account: AccountRow, kind: 'd' | 'm'): Store => {
  if (kind === 'm') return new MailboxStore(account)
  if (!toAccount(account).hasDrive) throw new AppError(409, 'drive_scope', 'Connect this account with Google sign-in to use its Drive.')
  return new DriveStore(account)
}

export async function openSpace(userId: number, spaceId: string): Promise<Store> {
  const { kind, accountId } = parseSpace(spaceId)
  return storeFor(await getAccount(userId, accountId), kind)
}

export async function openFile(userId: number, ref: string): Promise<{ store: Store; id: string; spaceId: string }> {
  const at = ref.indexOf('~')
  const spaceId = ref.slice(0, at)
  const id = ref.slice(at + 1)
  if (at < 2 || !id) throw notFound('That file')
  return { store: await openSpace(userId, spaceId), id, spaceId }
}

/** Adds the space to every id, so a file can be named with one string everywhere outside this folder. */
export const outward = (spaceId: string, item: FileItem): FileItem => ({ ...item, id: `${spaceId}~${item.id}`, parentId: item.parentId ? `${spaceId}~${item.parentId}` : null })
export const outwardPage = (spaceId: string, page: FilePage): FilePage => ({ ...page, items: page.items.map((i) => outward(spaceId, i)), trail: [{ id: 'root', name: '' }, ...page.trail].map((t) => ({ ...t, id: `${spaceId}~${t.id}` })) })

export async function listSpaces(userId: number): Promise<StorageSpace[]> {
  const accounts = await listAccounts(userId)
  const spaces = accounts.flatMap((row) => {
    const account = toAccount(row)
    const base = { accountId: row.id, email: row.email, provider: row.provider, color: row.color }
    return [...(account.hasDrive ? [{ ...base, row, id: `d${row.id}`, kind: 'drive' as const }] : []), { ...base, row, id: `m${row.id}`, kind: 'mailbox' as const }]
  })
  return Promise.all(
    spaces.map(async ({ row, ...space }) => {
      try {
        return { ...space, ...(await storeFor(row, space.kind === 'drive' ? 'd' : 'm').usage()), problem: null }
      } catch (error) {
        return { ...space, used: null, total: null, maxFileSize: settings().limits.fileMb * 1024 * 1024, problem: error instanceof AppError ? error.message : 'This storage could not be reached.' }
      }
    }),
  )
}

/** Folder ids travel with their space in front, like every other id; stores want them bare. */
export const bare = (folder: string) => folder.slice(folder.indexOf('~') + 1)

/** Reads a stored file into memory, for attaching or showing inside a message. */
export async function openStoredFile(userId: number, ref: string): Promise<{ name: string; mime: string; data: Buffer }> {
  const { store, id } = await openFile(userId, ref)
  const file = await store.read(id)
  return { name: file.name, mime: file.mime, data: await buffer(file.stream) }
}

export async function toTemporaryFile(source: { name: string; mime: string; stream: NodeJS.ReadableStream }): Promise<LocalFile> {
  const target = path.join(dirs.tmp, randomToken(12))
  try {
    await pipeline(source.stream, fs.createWriteStream(target, { mode: 0o600 }))
  } catch (error) {
    await remove(target)
    throw error
  }
  return { path: target, size: (await fs.promises.stat(target)).size, name: source.name, mime: source.mime }
}

export async function copyFile(userId: number, ref: string, targetSpace: string, parentId: string, name?: string): Promise<FileItem> {
  const { store, id } = await openFile(userId, ref)
  const target = await openSpace(userId, targetSpace)
  const source = await store.read(id)
  const local = await toTemporaryFile({ ...source, name: name ?? source.name })
  try {
    return outward(targetSpace, await target.create(local, parentId))
  } finally {
    await remove(local.path)
  }
}
