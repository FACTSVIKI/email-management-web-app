import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { config } from '../config.ts'
import { badRequest, upstream } from './errors.ts'

/** Addresses that belong to this machine or a private network, not to the public internet. */
const internal = new net.BlockList()
for (const [range, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) internal.addSubnet(range, bits, 'ipv4')
for (const [range, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const)
  internal.addSubnet(range, bits, 'ipv6')

export function isInternal(address: string): boolean {
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1]
  const ip = mapped ?? address
  const family = net.isIP(ip)
  return family === 0 || internal.check(ip, family === 4 ? 'ipv4' : 'ipv6')
}

/**
 * Resolves a mail server someone typed in, refusing private addresses so the app cannot be used
 * to probe the network it runs in. Returns the address to connect to, so it cannot change afterwards.
 */
export async function resolvePublicHost(host: string): Promise<string> {
  let addresses: dns.LookupAddress[]
  try {
    addresses = await dns.promises.lookup(host, { all: true, verbatim: false })
  } catch {
    throw upstream(`No server was found at ${host}. Check the spelling.`, 'host_not_found')
  }
  if (!config.allowPrivateMailHosts && addresses.some((a) => isInternal(a.address)))
    throw badRequest(`${host} is on a private network. An administrator can allow this with ALLOW_PRIVATE_MAIL_HOSTS.`)
  return addresses[0]!.address
}

/** Checked at the moment of connecting, so a name cannot resolve to one address now and another later. */
const guardedLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, found) => {
    if (error) return callback(error, '', 0)
    if (found.some((a) => isInternal(a.address))) return callback(Object.assign(new Error('Private address'), { code: 'EPRIVATE' }), '', 0)
    if ((options as dns.LookupAllOptions).all) (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, found)
    else callback(null, found[0]!.address, found[0]!.family)
  })
}

export interface Fetched {
  url: string
  type: string
  body: Buffer
}

/** Downloads a public page someone asked for, with limits on size, time and redirects. */
export async function fetchPublic(address: string, limits: { bytes: number; ms?: number; accept?: string }): Promise<Fetched> {
  let url = address
  for (let hop = 0; hop < 5; hop++) {
    const target = URL.canParse(url) ? new URL(url) : null
    if (!target || !['http:', 'https:'].includes(target.protocol) || target.username) throw badRequest('Enter a full web address that starts with https://.')
    if (net.isIP(target.hostname.replace(/^\[|\]$/g, '')) && isInternal(target.hostname.replace(/^\[|\]$/g, ''))) throw badRequest('That address is on a private network.')
    const result = await new Promise<Fetched | { redirect: string }>((resolve, reject) => {
      const request = (target.protocol === 'https:' ? https : http).get(
        target,
        { lookup: guardedLookup, timeout: limits.ms ?? 12_000, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TemplateImport/1.0)', Accept: limits.accept ?? '*/*' } },
        (response) => {
          const status = response.statusCode ?? 0
          if (status >= 300 && status < 400 && response.headers.location) {
            response.resume()
            return resolve({ redirect: new URL(response.headers.location, target).href })
          }
          if (status !== 200) {
            response.resume()
            return reject(upstream(`${target.hostname} answered with an error (${status}).`))
          }
          const chunks: Buffer[] = []
          let size = 0
          response.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > limits.bytes) {
              request.destroy()
              return reject(badRequest(`That page is larger than ${Math.round(limits.bytes / 1024 / 1024)} MB.`))
            }
            chunks.push(chunk)
          })
          response.on('end', () => resolve({ url: target.href, type: response.headers['content-type'] ?? '', body: Buffer.concat(chunks) }))
          response.on('error', reject)
        },
      )
      request.on('timeout', () => request.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })))
      request.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'EPRIVATE') reject(badRequest('That address is on a private network.'))
        else reject(upstream(`${target.hostname} could not be reached.`))
      })
      setTimeout(() => request.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), 20_000).unref()
    })
    if ('redirect' in result) url = result.redirect
    else return result
  }
  throw upstream('That address redirects too many times.')
}
