import crypto from 'node:crypto'
import { randomToken } from '../lib/crypto.ts'
import { AppError, upstream } from '../lib/errors.ts'
import { ask, type Answer } from '../lib/https.ts'
import { googleConfig } from '../lib/settings.ts'

export const MAIL_SCOPE = 'https://mail.google.com/'
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive'
const SCOPES = ['openid', 'email', 'profile', MAIL_SCOPE, DRIVE_SCOPE]

export interface GoogleTokens {
  accessToken: string
  refreshToken: string
  /** Milliseconds since the epoch. */
  expiresAt: number
}

export interface GoogleGrant extends GoogleTokens {
  scopes: string[]
  sub: string
  email: string
  name: string
}

export const googleExpired = () => new AppError(409, 'google_expired', 'Google access has expired or was removed. Reconnect the account.')

const needConfig = () => {
  const config = googleConfig()
  if (!config) throw upstream('Google sign-in has not been set up on this site yet.', 'google_off')
  return config
}

export function authorizeUrl(state: string, loginHint?: string): { url: string; verifier: string } {
  const config = needConfig()
  const verifier = randomToken(48)
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    state,
    // Without both of these Google only returns a refresh token the first time someone agrees.
    access_type: 'offline',
    prompt: 'consent select_account',
    include_granted_scopes: 'true',
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    ...(loginHint ? { login_hint: loginHint } : {}),
  }).toString()
  return { url: url.href, verifier }
}

async function tokenRequest(form: Record<string, string>): Promise<Record<string, any>> {
  const config = needConfig()
  let response: Answer
  try {
    response = await ask('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...form }), patience: 20_000 })
  } catch {
    throw upstream('Google could not be reached. Try again in a moment.')
  }
  const data = (await response.json().catch(() => ({}))) as Record<string, any>
  if (response.ok) return data
  if (data.error === 'invalid_grant') throw googleExpired()
  if (data.error === 'invalid_client' || data.error === 'unauthorized_client')
    throw upstream('Google did not accept this site’s client ID or secret. An administrator needs to check them.', 'google_setup')
  throw upstream(`Google refused the request (${data.error_description ?? data.error ?? response.status}).`)
}

export async function exchangeCode(code: string, verifier: string): Promise<GoogleGrant> {
  const data = await tokenRequest({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: needConfig().redirectUri })
  if (!data.refresh_token) throw upstream('Google did not allow lasting access. Try connecting again.')
  let response: Answer
  try {
    response = await ask('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${data.access_token}` }, patience: 20_000 })
  } catch {
    throw upstream('Google could not be reached. Try again in a moment.')
  }
  const person = (await response.json().catch(() => ({}))) as Record<string, any>
  if (!response.ok || !person.sub || !person.email || person.email_verified === false) throw upstream('Google did not confirm the email address of that account.')
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000,
    scopes: String(data.scope ?? '').split(' ').filter(Boolean),
    sub: String(person.sub),
    email: String(person.email).toLowerCase(),
    name: String(person.name ?? person.email.split('@')[0]),
  }
}

export async function refresh(tokens: GoogleTokens): Promise<GoogleTokens> {
  const data = await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken })
  return { accessToken: data.access_token, refreshToken: data.refresh_token ?? tokens.refreshToken, expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000 }
}

export async function revoke(tokens: GoogleTokens): Promise<void> {
  await ask('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: tokens.refreshToken }), patience: 10_000 }).then((answer) => answer.stream.resume(), () => {})
}
