import type { Provider, ServerSettings } from '../../shared/types.ts'

export interface Preset {
  label: string
  imap: ServerSettings
  smtp: ServerSettings
}

const tls = (host: string, port: number): ServerSettings => ({ host, port, security: 'tls' })

export const presets: Record<Exclude<Provider, 'custom'>, Preset> = {
  gmail: { label: 'Gmail', imap: tls('imap.gmail.com', 993), smtp: tls('smtp.gmail.com', 465) },
  yahoo: { label: 'Yahoo Mail', imap: tls('imap.mail.yahoo.com', 993), smtp: tls('smtp.mail.yahoo.com', 465) },
  yandex: { label: 'Yandex Mail', imap: tls('imap.yandex.com', 993), smtp: tls('smtp.yandex.com', 465) },
}

/** Other well-known services, connected as "custom" with their servers filled in. */
export const knownDomains: Record<string, Preset & { note?: string }> = Object.fromEntries(
  (
    [
      [['icloud.com', 'me.com', 'mac.com'], { label: 'iCloud Mail', imap: tls('imap.mail.me.com', 993), smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' }, note: 'iCloud needs an app-specific password from your Apple Account page.' }],
      [['zoho.com', 'zohomail.com'], { label: 'Zoho Mail', imap: tls('imap.zoho.com', 993), smtp: tls('smtp.zoho.com', 465), note: 'Turn on IMAP in Zoho Mail settings first.' }],
      [['aol.com', 'aim.com'], { label: 'AOL Mail', imap: tls('imap.aol.com', 993), smtp: tls('smtp.aol.com', 465), note: 'AOL needs an app password from your account security page.' }],
      [['fastmail.com', 'fastmail.fm'], { label: 'Fastmail', imap: tls('imap.fastmail.com', 993), smtp: tls('smtp.fastmail.com', 465), note: 'Fastmail needs an app password from Settings.' }],
      [['mail.ru', 'inbox.ru', 'list.ru', 'bk.ru'], { label: 'Mail.ru', imap: tls('imap.mail.ru', 993), smtp: tls('smtp.mail.ru', 465), note: 'Mail.ru needs a password for external apps from its security settings.' }],
      [['gmx.com', 'gmx.us'], { label: 'GMX', imap: tls('imap.gmx.com', 993), smtp: { host: 'mail.gmx.com', port: 587, security: 'starttls' }, note: 'Turn on IMAP in GMX settings first.' }],
    ] as [string[], Preset & { note?: string }][]
  ).flatMap(([domains, preset]) => domains.map((d) => [d, preset])),
)

const services = new Map([...Object.values(presets), ...Object.values(knownDomains)].flatMap(({ label, imap, smtp }) => [[imap.host, label], [smtp.host, label]] as const))
/** The name of a well-known service by its server. When one of those cannot be reached, the reason is on this side. */
export const serviceAt = (host: string): string | null => services.get(host) ?? null

/** What Node calls the many ways in which a certificate can be wrong. */
export const CERTIFICATE = /^(CERT_|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_|ERR_TLS_CERT)/

/** The other usual way to hand in mail. Some networks leave only one of the two open. */
export function otherWay({ host, port, security }: ServerSettings): ServerSettings | null {
  if (port === 465 && security === 'tls') return { host, port: 587, security: 'starttls' }
  if (port === 587 && security === 'starttls') return { host, port: 465, security: 'tls' }
  return null
}

export const MICROSOFT_NOTE = 'Outlook.com, Hotmail and Microsoft 365 no longer let other apps sign in with a password, so they cannot be connected here.'
export const isMicrosoft = (domain: string) => /^(outlook|hotmail|live|msn)\.[a-z.]+$/.test(domain)

export function providerForDomain(domain: string): Exclude<Provider, 'custom'> | null {
  if (/^(gmail|googlemail)\.com$/.test(domain)) return 'gmail'
  if (domain !== 'yahoo.co.jp' && /^(yahoo\.[a-z.]+|ymail\.com|rocketmail\.com|myyahoo\.com)$/.test(domain)) return 'yahoo'
  if (/^(yandex\.[a-z.]+|ya\.ru)$/.test(domain)) return 'yandex'
  return null
}

/** What went wrong with a password, in the terms of the service that refused it. */
export const passwordAdvice: Record<Provider, string> = {
  gmail: 'Google didn’t accept that password. Use a 16-character app password, not your normal Google password.',
  yahoo: 'Yahoo didn’t accept that password. Use an app password from Yahoo’s account security page, not your normal password.',
  yandex: 'Yandex didn’t accept that password. Turn on IMAP under Email clients in Yandex Mail settings, then use an app password.',
  custom: 'The mail server didn’t accept that username and password.',
}
