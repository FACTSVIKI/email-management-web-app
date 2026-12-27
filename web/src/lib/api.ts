import { DATA_PART, dashed, isPlain, JSON_HEADER, METHOD_HEADER, toHex, type FormInfo } from '@shared/transport'

/** Talks to the server. Every failure becomes an ApiError with a message that can be shown as it is. */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'ApiError'
  }
  /** Problems with single fields, by field name. */
  get fields(): Record<string, string> {
    return (this.extra.fields as Record<string, string> | undefined) ?? {}
  }
}

export const messageOf = (error: unknown): string => (error instanceof Error && error.message ? error.message : 'Something went wrong. Try again.')

/** Set by the session, so that an expired sign-in or a new requirement is noticed wherever it shows up. */
export const signals = { signedOut: () => {}, gate: () => {}, /** Something was changed on the server. */ wrote: () => {} }

const HEADERS = { 'X-Requested-With': 'nightpost', Accept: 'application/json' }
type Params = Record<string, string | number | boolean | null | undefined>

export function withParams(path: string, params: Params = {}): string {
  const given = Object.entries(params).flatMap(([name, value]) => (value === undefined || value === null || value === '' || value === false ? [] : [[name, String(value)] as const]))
  if (!given.length) return path
  return `${path}?${given.every(([, value]) => isPlain(value)) ? new URLSearchParams(given.map(([name, value]) => [name, value])) : `_=${toHex(JSON.stringify(Object.fromEntries(given)))}`}`
}

const LARGE = 5_000_000
const TOO_LARGE = 'This is larger than the server lets through. The administrator can ask the hosting company for a higher limit.'

/** What to say about an answer that does not come from the app, but from something in front of it. */
function fromOutside(status: number, sent: number): string {
  if (status === 413 || (status >= 400 && status < 502 && sent > LARGE)) return TOO_LARGE
  if (status < 300 || status === 403 || status === 406) return 'A firewall in front of this site stopped that. Reload the page and try again. If it keeps happening, the administrator can ask the hosting company about it.'
  if (status >= 502) return 'The server is not answering. Try again in a moment.'
  return 'Something went wrong. Try again.'
}

/** Hands over what the server answered, or throws what went wrong. `sent` is the size of the files that went with the question. */
function read<T>(status: number, text: string, sent = 0): T {
  let data
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    throw new ApiError(status, 'server', fromOutside(status, sent))
  }
  if (status >= 200 && status < 300) return data as T
  const { code = 'server', message = fromOutside(status, sent), ...extra } = data?.error ?? {}
  if (status === 401 && code === 'signed_out') signals.signedOut()
  if (code === 'gate') signals.gate()
  throw new ApiError(status, code, message, extra)
}

const OFFLINE = 'Could not reach the server. Check your connection and try again.'

/** Fields and files that are sent together. */
export class Form {
  readonly fields: Record<string, string> = {}
  readonly files: { field: string; file: File }[] = []
}
export function formOf(values: Record<string, string | File | File[] | undefined>): Form {
  const form = new Form()
  for (const [field, value] of Object.entries(values)) {
    if (typeof value === 'string') form.fields[field] = value
    else for (const file of Array.isArray(value) ? value : value ? [value] : []) form.files.push({ field, file })
  }
  return form
}

const part = (content: Blob | string) => new Blob([content], { type: 'application/octet-stream' })

/** Puts a request into the shape that firewalls of hosting companies let through. shared/transport.ts explains it. */
async function pack(method: string, body: unknown): Promise<{ method: string; headers: Record<string, string>; body?: FormData }> {
  if (method === 'GET') return { method, headers: HEADERS }
  const headers = method === 'POST' ? HEADERS : { ...HEADERS, [METHOD_HEADER]: method }
  if (body === undefined) return { method: 'POST', headers }
  const form = new FormData()
  if (!(body instanceof Form)) {
    form.append(DATA_PART, part(JSON.stringify(body)), DATA_PART)
    return { method: 'POST', headers: { ...headers, [JSON_HEADER]: 'json' }, body: form }
  }
  const marked = await Promise.all(body.files.map(({ file }) => dashed(file).catch(() => { throw new ApiError(0, 'unreadable', `${file.name} could not be read. Choose it again.`) })))
  const info: FormInfo = { fields: body.fields, files: body.files.map(({ file }, i) => ({ name: file.name, type: file.type, dashed: marked[i] !== null })) }
  form.append(DATA_PART, part(JSON.stringify(info)), DATA_PART)
  body.files.forEach(({ field, file }, i) => form.append(field, part(marked[i] ?? file), 'file'))
  return { method: 'POST', headers, body: form }
}

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const request = await pack(method, body)
  let response: Response
  let text: string
  try {
    response = await fetch(`/api${path}`, { ...request, signal, credentials: 'same-origin' })
    text = await response.text()
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error
    throw new ApiError(0, 'offline', OFFLINE)
  }
  const answer = read<T>(response.status, text)
  if (method !== 'GET') signals.wrote()
  return answer
}

export const api = {
  get: <T>(path: string, params?: Params, signal?: AbortSignal) => call<T>('GET', withParams(path, params), undefined, signal),
  post: <T = { ok: true }>(path: string, body?: unknown, signal?: AbortSignal) => call<T>('POST', path, body, signal),
  put: <T = { ok: true }>(path: string, body?: unknown) => call<T>('PUT', path, body),
  patch: <T = { ok: true }>(path: string, body?: unknown) => call<T>('PATCH', path, body),
  delete: <T = { ok: true }>(path: string, body?: unknown) => call<T>('DELETE', path, body),
}

export interface Sending<T> {
  done: Promise<T>
  cancel(): void
}

/** Sends files with progress, which fetch cannot report. */
export function sendForm<T>(method: 'POST' | 'PUT', path: string, form: Form, onProgress?: (fraction: number) => void): Sending<T> {
  const request = new XMLHttpRequest()
  const canceled = () => new DOMException('Canceled', 'AbortError')
  const sent = form.files.reduce((sum, { file }) => sum + file.size, 0)
  let stopped = false
  const send = async () => {
    const { headers, body, ...packed } = await pack(method, form)
    if (stopped) throw canceled()
    return new Promise<T>((resolve, reject) => {
      request.open(packed.method, `/api${path}`)
      for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value)
      request.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
      request.onload = () => {
        try {
          resolve(read<T>(request.status, request.responseText, sent))
          signals.wrote()
        } catch (error) {
          reject(error)
        }
      }
      // Some servers simply hang up on a file that is too large for them.
      request.onerror = () => reject(new ApiError(0, 'offline', sent > LARGE ? 'The connection broke off. If that happens with every large file, the server only lets smaller ones through.' : OFFLINE))
      request.onabort = () => reject(canceled())
      request.send(body)
    })
  }
  return {
    done: send(),
    cancel: () => {
      stopped = true
      request.abort()
    },
  }
}

export const isAbort = (error: unknown) => (error as Error | null)?.name === 'AbortError'
