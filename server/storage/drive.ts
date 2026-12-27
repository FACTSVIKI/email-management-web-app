import { buffer } from 'node:stream/consumers'
import type { FileItem, FilePage } from '../../shared/types.ts'
import { sha256 } from '../lib/crypto.ts'
import { googleExpired } from '../google/oauth.ts'
import { AppError, notFound, upstream } from '../lib/errors.ts'
import { ask, type Answer, type Ask } from '../lib/https.ts'
import { settings } from '../lib/settings.ts'
import { googleTokens, type AccountRow } from '../mail/accounts.ts'
import { cachedThumb, canThumb, makeThumb } from './thumbs.ts'
import type { FileQuery, LocalFile, Store } from './types.ts'

const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
const FOLDER = 'application/vnd.google-apps.folder'
const FIELDS = 'id,name,mimeType,size,modifiedTime,parents,thumbnailLink,webViewLink'

interface DriveFile { id: string; name: string; mimeType: string; size?: string; modifiedTime: string; parents?: string[]; thumbnailLink?: string; webViewLink?: string }

/** Google's own document types have no file behind them; this is what they become when they leave Drive. */
const EXPORT: Record<string, { mime: string; ext: string }> = {
  'application/vnd.google-apps.document': { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' },
  'application/vnd.google-apps.spreadsheet': { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' },
  'application/vnd.google-apps.presentation': { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: 'pptx' },
  'application/vnd.google-apps.drawing': { mime: 'image/png', ext: 'png' },
}
const TYPES: Record<NonNullable<FileQuery['type']>, string> = {
  image: "mimeType contains 'image/'",
  pdf: "mimeType = 'application/pdf'",
  video: "mimeType contains 'video/'",
  audio: "mimeType contains 'audio/'",
  document: "(mimeType contains 'text/' or mimeType contains 'officedocument' or mimeType contains 'msword' or mimeType contains 'ms-excel' or mimeType contains 'ms-powerpoint' or mimeType contains 'opendocument' or mimeType = 'application/vnd.google-apps.document' or mimeType = 'application/vnd.google-apps.spreadsheet' or mimeType = 'application/vnd.google-apps.presentation')",
}
const quoted = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

export class DriveStore implements Store {
  private static folders = new Map<string, { name: string; parent: string | null; at: number }>()
  constructor(private readonly account: AccountRow) {}

  private async request(url: string, options: Ask = {}, again = true): Promise<Answer> {
    const { accessToken } = await googleTokens(this.account)
    let response: Answer
    try {
      response = await ask(url, { patience: 120_000, ...options, headers: { Authorization: `Bearer ${accessToken}`, ...options.headers } })
    } catch {
      throw upstream('Google Drive could not be reached. Try again in a moment.')
    }
    if (response.ok) return response
    if (response.status === 401 && again) {
      response.stream.resume()
      await googleTokens(this.account, true)
      return this.request(url, options, false)
    }
    const problem = ((await response.json().catch(() => ({}))) as { error?: { message?: string; errors?: { reason?: string }[] } }).error
    const reason = problem?.errors?.[0]?.reason ?? ''
    if (response.status === 404) throw notFound('That file')
    if (response.status === 401) throw googleExpired()
    if (reason === 'storageQuotaExceeded') throw new AppError(409, 'storage_full', 'This Google storage is full. Free up some space and try again.')
    if (reason === 'insufficientPermissions') throw new AppError(409, 'drive_scope', 'Google Drive access was not allowed for this account. Reconnect it and tick the Drive box.')
    if (reason === 'accessNotConfigured' || reason === 'SERVICE_DISABLED') throw upstream('The Google Drive API is turned off in this site’s Google project. An administrator needs to turn it on.', 'drive_off')
    if (/rateLimit/i.test(reason) || response.status === 429) throw upstream('Google Drive is busy. Try again in a moment.')
    throw upstream(problem?.message ? `Google Drive answered: ${problem.message.slice(0, 200)}` : 'Google Drive ran into a problem. Try again.')
  }

  private async json<T>(url: string, options: Ask = {}): Promise<T> {
    const headers = options.body ? { 'Content-Type': 'application/json; charset=UTF-8', ...options.headers } : options.headers
    return (await this.request(url, { ...options, headers })).json() as Promise<T>
  }

  private item(file: DriveFile): FileItem {
    const isFolder = file.mimeType === FOLDER
    if (isFolder) DriveStore.folders.set(file.id, { name: file.name, parent: file.parents?.[0] ?? null, at: Date.now() })
    return {
      id: file.id,
      name: file.name,
      mime: file.mimeType,
      size: Number(file.size ?? 0),
      isFolder,
      parentId: file.parents?.[0] ?? null,
      modifiedAt: file.modifiedTime,
      hasThumb: Boolean(file.thumbnailLink) || canThumb(file.mimeType),
      webLink: isFolder ? null : (file.webViewLink ?? null),
      isGoogleDoc: !isFolder && file.mimeType.startsWith('application/vnd.google-apps.'),
    }
  }

  private raw = (id: string) => this.json<DriveFile>(`${API}/files/${encodeURIComponent(id)}?${new URLSearchParams({ fields: FIELDS, supportsAllDrives: 'true' })}`)

  async usage() {
    const { storageQuota } = await this.json<{ storageQuota: { limit?: string; usage?: string } }>(`${API}/about?fields=storageQuota`)
    return { used: Number(storageQuota.usage ?? 0), total: storageQuota.limit ? Number(storageQuota.limit) : null, maxFileSize: settings().limits.fileMb * 1024 * 1024 }
  }

  private async trail(folder: string): Promise<{ id: string; name: string }[]> {
    const out: { id: string; name: string }[] = []
    let id: string | null = folder
    for (let depth = 0; id && id !== 'root' && depth < 12; depth++) {
      let known = DriveStore.folders.get(id)
      if (!known || Date.now() - known.at > 600_000) {
        const file: DriveFile = await this.raw(id)
        known = { name: file.name, parent: file.parents?.[0] ?? null, at: Date.now() }
        DriveStore.folders.set(id, known)
      }
      // The top folder is reached by its real id here, but shown under its own name elsewhere.
      if (!known.parent) break
      out.unshift({ id, name: known.name })
      id = known.parent
    }
    return out
  }

  async list(query: FileQuery): Promise<FilePage> {
    const conditions = ['trashed = false']
    if (query.q) conditions.push(`name contains ${quoted(query.q)}`)
    else if (!query.type) conditions.push(`${quoted(query.folder)} in parents`)
    if (query.type) conditions.push(TYPES[query.type])
    const order = { name: 'folder,name_natural', recent: 'folder,modifiedTime desc', size: 'folder,quotaBytesUsed desc' }[query.sort ?? 'name']
    const [page, trail] = await Promise.all([
      this.json<{ files: DriveFile[]; nextPageToken?: string }>(
        `${API}/files?${new URLSearchParams({ q: conditions.join(' and '), pageSize: '60', orderBy: order, fields: `nextPageToken,files(${FIELDS})`, spaces: 'drive', ...(query.pageToken ? { pageToken: query.pageToken } : {}) })}`,
      ),
      query.q || query.type ? [] : this.trail(query.folder),
    ])
    return { items: page.files.map((f) => this.item(f)), nextPageToken: page.nextPageToken ?? null, trail }
  }

  async stat(id: string) {
    return this.item(await this.raw(id))
  }

  async read(id: string) {
    const file = await this.raw(id)
    const as = EXPORT[file.mimeType]
    if (file.mimeType.startsWith('application/vnd.google-apps.') && !as) throw new AppError(422, 'not_a_file', 'This item only exists inside Google Drive and can’t be downloaded.')
    const response = await this.request(as ? `${API}/files/${encodeURIComponent(id)}/export?${new URLSearchParams({ mimeType: as.mime })}` : `${API}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`)
    const name = as && !file.name.toLowerCase().endsWith('.' + as.ext) ? `${file.name}.${as.ext}` : file.name
    return { name, mime: as?.mime ?? file.mimeType, size: as ? null : Number(file.size ?? 0), stream: response.stream }
  }

  /** Sends the bytes in a second request, straight from disk, which also works for large files. */
  private async send(url: string, method: string, metadata: object, file: LocalFile): Promise<FileItem> {
    const start = await this.request(`${url}?${new URLSearchParams({ uploadType: 'resumable', fields: FIELDS, supportsAllDrives: 'true' })}`, {
      method,
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': file.mime, 'X-Upload-Content-Length': String(file.size) },
      body: JSON.stringify(metadata),
    })
    const target = start.header('location')
    start.stream.resume()
    if (!target) throw upstream('Google Drive did not accept the upload. Try again.')
    const done = await this.request(target, { method: 'PUT', headers: { 'Content-Type': file.mime }, body: file })
    const saved = (await done.json()) as DriveFile
    return this.stat(saved.id)
  }

  create = (file: LocalFile, parentId: string) => this.send(`${UPLOAD}/files`, 'POST', { name: file.name, mimeType: file.mime, parents: [parentId] }, file)
  replace = (id: string, file: LocalFile) => this.send(`${UPLOAD}/files/${encodeURIComponent(id)}`, 'PATCH', { name: file.name }, file)

  async update(id: string, change: { name?: string; parentId?: string }) {
    const params = new URLSearchParams({ fields: FIELDS, supportsAllDrives: 'true' })
    if (change.parentId) {
      const { parents } = await this.raw(id)
      params.set('addParents', change.parentId)
      if (parents?.length) params.set('removeParents', parents.join(','))
    }
    DriveStore.folders.delete(id)
    return this.item(await this.json<DriveFile>(`${API}/files/${encodeURIComponent(id)}?${params}`, { method: 'PATCH', body: JSON.stringify(change.name ? { name: change.name } : {}) }))
  }

  async createFolder(name: string, parentId: string) {
    return this.item(await this.json<DriveFile>(`${API}/files?fields=${FIELDS}`, { method: 'POST', body: JSON.stringify({ name, mimeType: FOLDER, parents: [parentId] }) }))
  }

  async trash(id: string) {
    await this.json(`${API}/files/${encodeURIComponent(id)}?fields=id&supportsAllDrives=true`, { method: 'PATCH', body: JSON.stringify({ trashed: true }) })
  }

  async thumb(id: string) {
    const file = await this.raw(id)
    const data = await cachedThumb(sha256(`${id}:${file.modifiedTime}`).slice(0, 40), async () => {
      if (file.thumbnailLink && URL.canParse(file.thumbnailLink) && /(^|\.)(googleusercontent|google)\.com$/.test(new URL(file.thumbnailLink).hostname)) {
        const response = await this.request(file.thumbnailLink.replace(/=s\d+$/, '=s480')).catch(() => null)
        if (response) return (await makeThumb(await response.bytes())) ?? null
      }
      if (!canThumb(file.mimeType) || Number(file.size ?? 0) > 25 * 1024 * 1024) return null
      return makeThumb(await buffer((await this.read(id)).stream))
    })
    return data && { mime: 'image/webp', data }
  }

  async shareLink(id: string) {
    await this.json(`${API}/files/${encodeURIComponent(id)}/permissions?supportsAllDrives=true`, { method: 'POST', body: JSON.stringify({ role: 'reader', type: 'anyone' }) })
    const { webViewLink } = await this.raw(id)
    if (!webViewLink) throw upstream('Google Drive did not return a link for this file.')
    return webViewLink
  }
}
