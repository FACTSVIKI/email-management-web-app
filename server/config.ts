import fs from 'node:fs'
import path from 'node:path'
import { databaseServer } from './db/server.ts'
import { bool, int, str } from './lib/env.ts'
import { randomBytes } from './lib/random.ts'

const envFile = path.resolve(process.env.ENV_FILE || '.env')
if (fs.existsSync(envFile)) process.loadEnvFile(envFile)

/** On shared hosting, such as cPanel. Its start file sets this before anything else is loaded. */
const hosted = bool('HOSTED')

const port = int('PORT', 3000)
const dataDir = path.resolve(str('DATA_DIR', './data'))

export const config = {
  production: process.env.NODE_ENV === 'production',
  hosted,
  port,
  host: str('HOST', '0.0.0.0'),
  /** Pages ask for news every few seconds instead of keeping a connection open. Shared hosting counts every open one. */
  polling: bool('POLLING', hosted),
  /** Without APP_URL, shared hosting keeps the address in the database, where an administrator can change it. */
  addressIsSaved: hosted && !str('APP_URL'),
  trustProxy: Number(str('TRUST_PROXY', '0')) || 0,
  dataDir,
  db: {
    ...databaseServer(hosted),
    connections: int('DB_CONNECTIONS', hosted ? 5 : 16),
    user: str('DB_USER', 'nightpost'),
    password: process.env.DB_PASSWORD ?? '',
    database: str('DB_NAME', 'nightpost'),
  },
  admin: {
    name: str('ADMIN_NAME', 'Administrator'),
    email: str('ADMIN_EMAIL').toLowerCase(),
    password: process.env.ADMIN_PASSWORD ?? '',
  },
  smtp: {
    host: str('SMTP_HOST'),
    port: int('SMTP_PORT', 465),
    security: str('SMTP_SECURITY', 'tls') as 'tls' | 'starttls' | 'none',
    user: str('SMTP_USER'),
    password: process.env.SMTP_PASSWORD ?? '',
    from: str('SMTP_FROM'),
  },
  google: { clientId: str('GOOGLE_CLIENT_ID'), clientSecret: str('GOOGLE_CLIENT_SECRET') },
  /** Lets people connect mail servers on private networks (an office LAN, for example). */
  allowPrivateMailHosts: bool('ALLOW_PRIVATE_MAIL_HOSTS'),
} as const

/** The address people open. It is not part of the settings above, because on shared hosting it can change while the app runs. */
export const site = {
  url: str('APP_URL', `http://localhost:${port}`).replace(/\/+$/, ''),
  /** With https, sign-in cookies only travel over secure connections. */
  get secure() {
    return this.url.startsWith('https://')
  },
}

/**
 * The key that protects saved mailbox passwords and tokens. If APP_SECRET is not set, one is
 * generated on first start and kept in the data folder; losing it makes saved credentials unreadable.
 */
function loadSecret(): string {
  const fromEnv = str('APP_SECRET')
  if (fromEnv) {
    if (fromEnv.length < 32) throw new Error('APP_SECRET must be at least 32 characters long.')
    return fromEnv
  }
  const file = path.join(dataDir, 'secret.key')
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim()
  const secret = randomBytes(48).toString('base64url')
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  fs.writeFileSync(file, secret + '\n', { mode: 0o600 })
  return secret
}

export const appSecret = loadSecret()
