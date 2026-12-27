import fs from 'node:fs'
import type { IncomingMessage } from 'node:http'
import https from 'node:https'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'

/**
 * Asks other services over https. Node's own fetch reads answers with WebAssembly, which sets several gigabytes of
 * address space aside, and many hosting companies do not allow a program that much.
 */
export interface Ask {
  method?: string
  headers?: Record<string, string>
  body?: string | URLSearchParams | { path: string; size: number }
  /** How long nothing at all may happen, in milliseconds. */
  patience?: number
}

export class Answer {
  readonly status: number
  readonly ok: boolean
  constructor(readonly stream: IncomingMessage) {
    this.status = stream.statusCode ?? 0
    this.ok = this.status >= 200 && this.status < 300
  }
  header(name: string): string | null {
    const value = this.stream.headers[name]
    return typeof value === 'string' ? value : null
  }
  bytes(): Promise<Buffer> {
    return buffer(this.stream)
  }
  async json(): Promise<any> {
    return JSON.parse((await this.bytes()).toString('utf8'))
  }
}

function once(url: URL, { method = 'GET', headers = {}, body, patience = 60_000 }: Ask): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const text = body instanceof URLSearchParams ? body.toString() : body
    const length = text === undefined ? {} : { 'Content-Length': String(typeof text === 'string' ? Buffer.byteLength(text) : text.size) }
    const type = body instanceof URLSearchParams ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}
    const request = https.request(url, { method, headers: { ...type, ...headers, ...length } }, (message) => resolve(new Answer(message)))
    request.setTimeout(patience, () => request.destroy(Object.assign(new Error('No answer in time'), { code: 'ETIMEDOUT' })))
    request.on('error', reject)
    if (typeof text === 'object') pipeline(fs.createReadStream(text.path), request).catch(reject)
    else request.end(text)
  })
}

export async function ask(address: string, options: Ask = {}): Promise<Answer> {
  let url = new URL(address)
  let headers = options.headers
  for (let hops = 0; ; hops++) {
    const answer = await once(url, { ...options, headers })
    const next = answer.header('location')
    if (answer.status < 301 || answer.status > 308 || !next || (options.method ?? 'GET') !== 'GET' || hops === 5) return answer
    answer.stream.resume()
    const target = new URL(next, url)
    // What proves who we are is meant for the first address only.
    if (target.origin !== url.origin) headers = Object.fromEntries(Object.entries(headers ?? {}).filter(([name]) => name.toLowerCase() !== 'authorization'))
    url = target
  }
}
