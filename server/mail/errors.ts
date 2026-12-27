import type { ImapFlowError } from 'imapflow'
import type { Provider, ServerSettings } from '../../shared/types.ts'
import { googleExpired } from '../google/oauth.ts'
import { AppError, upstream } from '../lib/errors.ts'
import { CERTIFICATE, passwordAdvice, serviceAt } from './providers.ts'

type AnyError = Partial<ImapFlowError> & { code?: string; originalCode?: string; responseCode?: number; response?: unknown; command?: string; message?: string }

const refused = (e: AnyError) => Boolean(e.authenticationFailed) || e.code === 'EAUTH' || e.code === 'ENOAUTH' || e.serverResponseCode === 'AUTHENTICATIONFAILED'
export const isSignInFailure = (error: unknown) => !(error instanceof AppError) && refused((error ?? {}) as AnyError)
/** True when sending failed before any mail server was there, so nothing can have been sent. */
export const neverReached = (error: unknown) => !(error instanceof AppError) && ['CONN', 'STARTTLS'].includes((error as AnyError | null)?.command ?? '')

const TOO_SLOW = ['ETIMEDOUT', 'ETIMEOUT', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT', 'EHOSTUNREACH', 'ENETUNREACH']

/** Turns a protocol error into one sentence that says what happened and what to do. */
export function mailError(error: unknown, who: Provider | { provider: Provider; auth_type: 'password' | 'oauth' }, server: Pick<ServerSettings, 'host' | 'port'>, side: 'incoming' | 'outgoing'): AppError {
  if (error instanceof AppError) return error
  const e = (error ?? {}) as AnyError
  // Sending gives every failed connection the same code and keeps the real one beside it.
  const code = String(e.originalCode ?? e.code ?? '')
  const place = `${server.host}:${server.port}`
  const make = (kind: string, message: string) => upstream(message, kind)

  if (refused(e)) return typeof who === 'object' && who.auth_type === 'oauth' ? googleExpired() : make('mail_auth', passwordAdvice[typeof who === 'object' ? who.provider : who])
  if (['ENOTFOUND', 'EAI_AGAIN', 'EDNS'].includes(code)) return make('mail_connection', `No ${side} mail server was found at ${server.host}. Check the spelling.`)
  const service = serviceAt(server.host)
  if (service && CERTIFICATE.test(code))
    return make('mail_blocked', `Another server answered in the place of ${service}. Hosting companies do that to connections they don’t allow. The one of this site has to allow outgoing connections to ports 993, 465 and 587.`)
  if (service && (code === 'ECONNREFUSED' || TOO_SLOW.includes(code)))
    return make('mail_blocked', `This site can’t reach ${service} (${place}). If trying again doesn’t help, its hosting company blocks the connection and has to allow outgoing connections to ports 993, 465 and 587.`)
  if (code === 'ECONNREFUSED') return make('mail_connection', `${place} refused the connection. Check the port and security settings.`)
  if (TOO_SLOW.includes(code)) return make('mail_connection', `The ${side} server ${place} did not answer in time. Check the port, or try again.`)
  if (CERTIFICATE.test(code)) return make('mail_connection', `The security certificate of ${server.host} is not valid, so the connection was stopped.`)
  if (code.startsWith('ERR_SSL') || code === 'EPROTO' || code === 'ETLS' || e.tlsFailed) return make('mail_connection', `A secure connection to ${place} failed. Try the other security option, SSL/TLS or STARTTLS.`)
  if (code === 'ETHROTTLE') return make('mail_connection', 'The mail server asked us to slow down. Try again in a few minutes.')
  if (['ECONNRESET', 'EPIPE', 'NoConnection', 'EConnectionClosed', 'ECONNECTION', 'ESOCKET', 'ClosedAfterConnectTLS', 'ClosedAfterConnectText'].includes(code)) return make('mail_connection', `The connection to ${server.host} was closed. Try again.`)
  const said = typeof e.responseText === 'string' ? e.responseText : typeof e.response === 'string' ? e.response : ''
  return make('mail_error', said ? `The mail server answered: ${said.slice(0, 200)}` : `The ${side} mail server ran into a problem. Try again.`)
}

export const isConnectionLoss = (error: unknown) =>
  ['ECONNRESET', 'EPIPE', 'NoConnection', 'EConnectionClosed', 'ETIMEOUT', 'StateLogout'].includes(String((error as AnyError)?.code ?? ''))
