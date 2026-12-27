import dns from 'node:dns'
import net from 'node:net'
import type { Provider, Security, ServerSettings } from '../../shared/types.ts'
import { fetchPublic, resolvePublicHost } from '../lib/net-guard.ts'
import { isMicrosoft, knownDomains, MICROSOFT_NOTE, presets, providerForDomain } from './providers.ts'

export interface Discovery {
  provider: Provider
  label: string
  imap: ServerSettings | null
  smtp: ServerSettings | null
  username: string
  note: string | null
  /** False when the service cannot be connected with a password at all. */
  supported: boolean
}

const resolver = new dns.promises.Resolver({ timeout: 2500, tries: 1 })
const orNull = <T>(work: Promise<T>): Promise<T | null> => work.catch(() => null)

type Found = { imap: ServerSettings | null; smtp: ServerSettings | null }

/** Who handles mail for a domain says which service it really is, whatever the address looks like. */
async function fromMx(domain: string): Promise<Discovery['provider'] | 'microsoft' | 'zoho' | null> {
  const records = await orNull(resolver.resolveMx(domain))
  const hosts = (records ?? []).sort((a, b) => a.priority - b.priority).map((r) => r.exchange.toLowerCase())
  const has = (pattern: RegExp) => hosts.some((h) => pattern.test(h))
  if (has(/(^|\.)(google|googlemail)\.com$/)) return 'gmail'
  if (has(/(^|\.)yandex\.(net|ru)$/)) return 'yandex'
  if (has(/\.mail\.protection\.outlook\.com$/)) return 'microsoft'
  if (has(/(^|\.)zoho\.(com|eu|in)$/)) return 'zoho'
  return null
}

async function fromSrv(domain: string): Promise<Found> {
  const lookup = async (name: string, security: Security) => {
    const record = (await orNull(resolver.resolveSrv(`${name}._tcp.${domain}`)))?.sort((a, b) => a.priority - b.priority)[0]
    return record && record.name && record.name !== '.' ? { host: record.name, port: record.port, security } : null
  }
  const [imaps, imap, smtps, smtp] = await Promise.all([lookup('_imaps', 'tls'), lookup('_imap', 'starttls'), lookup('_submissions', 'tls'), lookup('_submission', 'starttls')])
  return { imap: imaps ?? imap, smtp: smtps ?? smtp }
}

/** Reads the servers out of a configuration file in Thunderbird's format, the safest kind of connection first. */
export function readAutoconfig(xml: string, email: string): (Found & { imap: ServerSettings; smtp: ServerSettings; username: string }) | null {
  const [local = '', domain = ''] = email.split('@')
  const server = (kind: 'incoming' | 'outgoing', type: 'imap' | 'smtp') => {
    const options: (ServerSettings & { username: string })[] = []
    // Every piece but the last ends where one server's description does.
    for (const piece of xml.replace(/<!--[\s\S]*?(-->|$)/g, '').split(new RegExp(`</${kind}Server\\s*>`, 'i')).slice(0, -1)) {
      const at = piece.toLowerCase().lastIndexOf(`<${kind}server`)
      const entry = at < 0 ? '' : piece.slice(at)
      if (!new RegExp(`^<\\w+\\s[^>]*type=["']${type}["']`, 'i').test(entry)) continue
      const text = (tag: string) =>
        (entry.match(new RegExp(`<${tag}>([^<]*)</${tag}>`, 'i'))?.[1] ?? '').trim().replace('%EMAILADDRESS%', email).replace('%EMAILLOCALPART%', local).replace('%EMAILDOMAIN%', domain).replace(/&amp;/g, '&')
      const socket = text('socketType').toUpperCase()
      const option = { host: text('hostname').toLowerCase(), port: Number(text('port')), security: (socket === 'SSL' ? 'tls' : socket === 'STARTTLS' ? 'starttls' : 'none') as Security, username: text('username') }
      if (/^[a-z0-9.-]+$/.test(option.host) && option.port > 0 && option.port < 65536) options.push(option)
    }
    return options.find((s) => s.security === 'tls') ?? options.find((s) => s.security === 'starttls') ?? options[0] ?? null
  }
  const imap = server('incoming', 'imap')
  const smtp = server('outgoing', 'smtp')
  if (!imap || !smtp) return null
  const { username, ...incoming } = imap
  const { username: _sameAsAbove, ...outgoing } = smtp
  return { imap: incoming, smtp: outgoing, username: username || email }
}

/** Thunderbird-style configuration files, published by the domain itself or by Mozilla's directory. */
async function fromAutoconfig(domain: string, email: string): Promise<(Found & { username: string }) | null> {
  const read = async (url: string) => {
    const page = await fetchPublic(url, { bytes: 64_000, ms: 5000 })
    const found = readAutoconfig(page.body.toString('utf8'), email)
    if (!found) throw new Error('incomplete')
    return found
  }
  return orNull(
    Promise.any([
      read(`https://autoconfig.${domain}/mail/config-v1.1.xml`),
      read(`https://${domain}/.well-known/autoconfig/mail/config-v1.1.xml`),
      read(`https://autoconfig.thunderbird.net/v1.1/${domain}`),
    ]),
  )
}

async function answers(host: string, port: number): Promise<boolean> {
  const address = await orNull(resolvePublicHost(host))
  if (!address) return false
  return new Promise((resolve) => {
    const socket = net.connect({ host: address, port, timeout: 3000 })
    const done = (ok: boolean) => {
      socket.destroy()
      resolve(ok)
    }
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
    socket.once('timeout', () => done(false))
  })
}

/** Tries the names most hosts use, and only reports servers that really answer. */
async function fromCommonNames(domain: string): Promise<Found> {
  const first = async (candidates: ServerSettings[]) => {
    const results = await Promise.all(candidates.map(async (c) => ((await answers(c.host, c.port)) ? c : null)))
    return results.find((r) => r !== null) ?? null
  }
  const [imap, smtp] = await Promise.all([
    first([`imap.${domain}`, `mail.${domain}`, domain].flatMap((host) => [{ host, port: 993, security: 'tls' as const }])),
    first([`smtp.${domain}`, `mail.${domain}`, domain].flatMap((host) => [{ host, port: 465, security: 'tls' as const }, { host, port: 587, security: 'starttls' as const }])),
  ])
  return { imap, smtp }
}

/** Works out how to connect an address, so most people never have to type a server name. */
export async function discover(email: string): Promise<Discovery> {
  const domain = email.split('@')[1]!
  const unsupported: Discovery = { provider: 'custom', label: 'Microsoft', imap: null, smtp: null, username: email, note: MICROSOFT_NOTE, supported: false }
  const preset = (provider: Exclude<Provider, 'custom'>, note: string | null = null): Discovery => ({ provider, ...presets[provider], username: email, note, supported: true })

  const direct = providerForDomain(domain)
  if (direct) return preset(direct)
  if (isMicrosoft(domain)) return unsupported
  const known = knownDomains[domain]
  if (known) return { provider: 'custom', label: known.label, imap: known.imap, smtp: known.smtp, username: email, note: known.note ?? null, supported: true }

  const [mx, srv, auto, guessed] = await Promise.all([fromMx(domain), fromSrv(domain), fromAutoconfig(domain, email), fromCommonNames(domain)])
  if (mx === 'gmail') return preset('gmail', `${domain} uses Google Workspace, so it connects the same way as Gmail.`)
  if (mx === 'yandex') return preset('yandex', `${domain} uses Yandex 360, so it connects the same way as Yandex Mail.`)
  if (mx === 'microsoft') return unsupported
  if (mx === 'zoho') return { provider: 'custom', label: 'Zoho Mail', imap: { host: 'imappro.zoho.com', port: 993, security: 'tls' }, smtp: { host: 'smtppro.zoho.com', port: 465, security: 'tls' }, username: email, note: 'Turn on IMAP in Zoho Mail settings first.', supported: true }
  return {
    provider: 'custom',
    label: domain,
    imap: auto?.imap ?? srv.imap ?? guessed.imap,
    smtp: auto?.smtp ?? srv.smtp ?? guessed.smtp,
    username: auto?.username ?? email,
    note: null,
    supported: true,
  }
}
