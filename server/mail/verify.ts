import { ImapFlow } from 'imapflow'
import nodemailer from 'nodemailer'
import { AppError } from '../lib/errors.ts'
import { resolvePublicHost } from '../lib/net-guard.ts'
import type { Provider, ServerSettings } from '../../shared/types.ts'
import { mailError, neverReached } from './errors.ts'
import { otherWay } from './providers.ts'

export interface ConnectionInput {
  provider: Provider
  email: string
  username?: string
  password: string
  imap: ServerSettings
  smtp: ServerSettings
}

/**
 * Where to connect, for either protocol. Names are looked up here, once, the way the rest of the machine
 * does it. The certificate is always checked against the name, not the address.
 */
export const endpoint = async (server: ServerSettings) => ({ host: await resolvePublicHost(server.host), servername: server.host })

export async function imapOptions(server: ServerSettings) {
  const { host, servername } = await endpoint(server)
  return {
    host,
    servername,
    port: server.port,
    secure: server.security === 'tls',
    ...(server.security === 'tls' ? {} : { doSTARTTLS: server.security === 'starttls' }),
    logger: false as const,
    connectionTimeout: 10_000,
    greetingTimeout: 12_000,
  }
}

export async function smtpOptions(server: ServerSettings) {
  const { host, servername } = await endpoint(server)
  return {
    host,
    port: server.port,
    secure: server.security === 'tls',
    requireTLS: server.security === 'starttls',
    ignoreTLS: server.security === 'none',
    tls: { servername },
    connectionTimeout: 10_000,
    greetingTimeout: 12_000,
    socketTimeout: 60_000,
  }
}

async function tryImap(input: ConnectionInput, user: string): Promise<void> {
  const client = new ImapFlow({ ...(await imapOptions(input.imap)), auth: { user, pass: input.password }, verifyOnly: true })
  client.on('error', () => {})
  try {
    await client.connect()
  } finally {
    client.close()
  }
}

/** Works with an outgoing server the way it is set, or the other usual way where that port is closed. Says which one it was. */
export async function eitherWay<T>(server: ServerSettings, work: (server: ServerSettings) => Promise<T>): Promise<{ result: T; server: ServerSettings }> {
  try {
    return { result: await work(server), server }
  } catch (error) {
    const other = otherWay(server)
    if (!other || !neverReached(error)) throw error
    try {
      return { result: await work(other), server: other }
    } catch (second) {
      throw neverReached(second) ? error : second
    }
  }
}

async function trySmtp(server: ServerSettings, user: string, pass: string): Promise<void> {
  const transport = nodemailer.createTransport({ ...(await smtpOptions(server)), auth: { user, pass } })
  try {
    await transport.verify()
  } finally {
    transport.close()
  }
}

/**
 * Signs in to both servers before anything is saved. Some services want the full address as the
 * username and some only the part before the @, so both are tried unless one was typed in.
 * Returns what worked.
 */
export async function verifyConnection(input: ConnectionInput): Promise<{ username: string; smtp: ServerSettings }> {
  const local = input.email.split('@')[0]!
  const candidates = input.username && input.username !== input.email ? [input.username] : [input.email, ...(input.provider === 'yandex' || input.provider === 'custom' ? [local] : [])]
  let failure: AppError | null = null
  for (const user of candidates) {
    const [imap, smtp] = await Promise.allSettled([tryImap(input, user), eitherWay(input.smtp, (server) => trySmtp(server, user, input.password))])
    if (imap.status === 'fulfilled' && smtp.status === 'fulfilled') return { username: user, smtp: smtp.value.server }
    const problems = {
      ...(imap.status === 'rejected' ? { imap: mailError(imap.reason, input.provider, input.imap, 'incoming') } : {}),
      ...(smtp.status === 'rejected' ? { smtp: mailError(smtp.reason, input.provider, input.smtp, 'outgoing') } : {}),
    }
    const first = (problems.imap ?? problems.smtp)!
    failure ??= new AppError(422, first.code, first.message, { imap: problems.imap?.message ?? null, smtp: problems.smtp?.message ?? null })
    // Only a refused sign-in is worth another try with a different username.
    if (first.code !== 'mail_auth') break
  }
  throw failure!
}
