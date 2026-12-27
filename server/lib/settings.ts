import { config, site as address } from '../config.ts'
import { db, json, toJson } from '../db/index.ts'
import { defaultSettings, type NavItem, type PrivateSettings, type PublicSettings, type SiteSettings } from '../../shared/settings.ts'
import type { Security } from '../../shared/types.ts'
import { encrypt, unlock } from './crypto.ts'

interface SmtpConfig { host: string; port: number; security: Security; user: string; password: string; from: string }
interface SavedSmtp { host: string; port: number; security: Security; user: string; secret: string; from: string }
interface SavedGoogle { clientId: string; secret: string }

let site: SiteSettings = defaultSettings
let smtp: SavedSmtp | null = null
let google: SavedGoogle | null = null
let savedAddress: string | null = null

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Saved values win; anything added in a newer version falls back to its default. */
export function merge<T>(base: T, saved: unknown): T {
  if (!isPlain(base) || !isPlain(saved)) return (saved === undefined ? base : saved) as T
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(saved)) if (key in out) out[key] = merge(out[key], value)
  return out as T
}

/** Keeps the saved order and labels, adds entries the saved copy does not know about yet. */
function mergeKeyed<T extends { key: string }>(base: T[], saved: T[]): T[] {
  const known = new Map(base.map((item) => [item.key, item]))
  const kept = saved.filter((item) => known.has(item.key)).map((item) => ({ ...known.get(item.key)!, ...item }))
  return [...kept, ...base.filter((item) => !kept.some((k) => k.key === item.key))]
}

function normalize(saved: unknown): SiteSettings {
  const next = merge(defaultSettings, saved)
  const nav = (list: NavItem[], base: NavItem[]) => mergeKeyed(base, list)
  return {
    ...next,
    nav: { user: nav(next.nav.user, defaultSettings.nav.user), admin: nav(next.nav.admin, defaultSettings.nav.admin) },
    dashboard: mergeKeyed(defaultSettings.dashboard, next.dashboard),
  }
}

export async function loadSettings(): Promise<void> {
  const rows = await db.rows<{ name: string; value: unknown }>('SELECT name, value FROM settings')
  const saved = Object.fromEntries(rows.map((r) => [r.name, json(r.value, {} as Record<string, unknown>)]))
  site = normalize(saved.site ?? {})
  smtp = (saved.smtp as unknown as SavedSmtp) ?? null
  google = (saved.google as unknown as SavedGoogle) ?? null
  savedAddress = (saved.address as { url?: string } | undefined)?.url ?? null
  if (config.addressIsSaved && savedAddress) address.url = savedAddress
}

async function save(name: string, value: unknown) {
  await db.run('INSERT INTO settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [name, toJson(value)])
}

export const settings = () => site

export async function saveSite(patch: Partial<SiteSettings>): Promise<SiteSettings> {
  const next = normalize({ ...site, ...patch })
  await save('site', next)
  site = next
  return site
}

export async function saveSmtp(input: Omit<SmtpConfig, 'password'> & { password?: string }): Promise<void> {
  const { password, ...rest } = input
  const next: SavedSmtp = { ...rest, secret: password ? encrypt(password) : (smtp?.secret ?? '') }
  await save('smtp', next)
  smtp = next
}

export async function saveGoogle(input: { clientId: string; clientSecret?: string }): Promise<void> {
  const next: SavedGoogle = { clientId: input.clientId, secret: input.clientSecret ? encrypt(input.clientSecret) : (google?.secret ?? '') }
  await save('google', next)
  google = next
}

/** On shared hosting the address is kept here instead of in a file, because it changes when a certificate or a new domain arrives. */
export async function saveAddress(url: string): Promise<void> {
  await save('address', { url })
  savedAddress = url
  if (config.addressIsSaved) address.url = url
}
export const hasAddress = () => savedAddress !== null

/** Outgoing server for the app's own mail (password resets, notices). The .env file wins over the admin panel. */
export function smtpConfig(): SmtpConfig | null {
  if (config.smtp.host) return { ...config.smtp, from: config.smtp.from || config.smtp.user }
  const password = smtp?.secret ? unlock(smtp.secret) : ''
  if (!smtp?.host || password === null) return null
  return { host: smtp.host, port: smtp.port, security: smtp.security, user: smtp.user, password, from: smtp.from || smtp.user }
}

export function googleConfig(): { clientId: string; clientSecret: string; redirectUri: string } | null {
  const redirectUri = `${address.url}/api/auth/google/callback`
  if (config.google.clientId && config.google.clientSecret) return { ...config.google, redirectUri }
  const clientSecret = google?.secret ? unlock(google.secret) : null
  return google?.clientId && clientSecret ? { clientId: google.clientId, clientSecret, redirectUri } : null
}

export function publicSettings(): PublicSettings {
  return {
    address: address.url,
    polling: config.polling,
    brand: { ...site.brand, logoUrl: site.brand.logo ? `/api/public/logo?v=${encodeURIComponent(site.brand.logo)}` : null },
    registration: { mode: site.registration.mode, google: site.registration.google && googleConfig() !== null },
    minPasswordLength: site.security.minPasswordLength,
    passwordResetByEmail: smtpConfig() !== null,
    googleConnected: googleConfig() !== null,
    providers: site.providers,
    limits: site.limits,
    verification: site.verification,
    templateCategories: site.templateCategories,
    profileFields: site.profileFields,
    nav: site.nav,
  }
}

export function privateSettings(): PrivateSettings {
  const fromEnv = Boolean(config.smtp.host)
  const works = smtpConfig()
  const mail = works ?? (smtp?.host ? smtp : null)
  const g = googleConfig()
  return {
    smtp: { host: mail?.host ?? '', port: mail?.port ?? 465, security: mail?.security ?? 'tls', user: mail?.user ?? '', from: mail?.from ?? '', hasPassword: Boolean(works?.password), fromEnv },
    google: { clientId: g?.clientId ?? google?.clientId ?? '', hasSecret: Boolean(g?.clientSecret), fromEnv: Boolean(config.google.clientId), redirectUri: `${address.url}/api/auth/google/callback` },
    address: { url: address.url, canChange: config.addressIsSaved },
    hosted: config.hosted,
  }
}
