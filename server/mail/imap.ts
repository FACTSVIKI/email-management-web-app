import { ImapFlow } from 'imapflow'
import { AppError } from '../lib/errors.ts'
import { setStatus, withCredentials, type AccountRow } from './accounts.ts'
import { isConnectionLoss, mailError } from './errors.ts'
import { imapOptions } from './verify.ts'

/**
 * Two connections per mailbox at most: `work` answers what a person is doing right now, `watch`
 * waits for new mail and syncs in the background, so a long sync never holds up opening a message.
 */
export type Lane = 'work' | 'watch'
interface Connection {
  client: ImapFlow | null
  opening: Promise<ImapFlow> | null
  busy: number
  usedAt: number
}

const connections = new Map<string, Connection>()
const failures = new Map<number, { until: number; error: AppError }>()
const keyOf = (accountId: number, lane: Lane) => `${accountId}:${lane}`

setInterval(() => {
  for (const [key, connection] of connections)
    if (key.endsWith(':work') && !connection.busy && !connection.opening && Date.now() - connection.usedAt > 240_000) {
      connections.delete(key)
      void connection.client?.logout().catch(() => connection.client?.close())
    }
}, 30_000).unref()

export const forgetFailures = (accountId: number) => void failures.delete(accountId)

async function open(account: AccountRow, lane: Lane): Promise<ImapFlow> {
  const { host, port } = { host: account.imap_host, port: account.imap_port }
  try {
    const client = await withCredentials(account, async (login) => {
      const fresh = new ImapFlow({
        ...(await imapOptions({ host, port, security: account.imap_security })),
        auth: 'pass' in login ? login : { user: login.user, accessToken: login.accessToken },
        // Google ends a session when the token behind it expires; closing first avoids a failed command.
        ...('expiresAt' in login ? { sessionExpires: login.expiresAt } : {}),
        clientInfo: { name: 'Nightpost' },
        autoIdleDelay: lane === 'watch' ? 1_000 : 20_000,
        maxIdleTime: 240_000,
        socketTimeout: 300_000,
      })
      fresh.on('error', () => {})
      await fresh.connect()
      return fresh
    })
    failures.delete(account.id)
    if (account.status !== 'ok') await setStatus(account, 'ok')
    return client
  } catch (error) {
    const problem = mailError(error, account, { host, port }, 'incoming')
    const signIn = problem.code === 'mail_auth' || problem.code === 'google_expired'
    // Hold back after a failure: repeated wrong passwords get people locked out by their provider.
    failures.set(account.id, { until: Date.now() + (signIn ? 60_000 : 8_000), error: problem })
    await setStatus(account, signIn ? 'auth_error' : 'error', problem.message)
    throw problem
  }
}

async function connect(account: AccountRow, lane: Lane): Promise<Connection & { client: ImapFlow }> {
  const key = keyOf(account.id, lane)
  let connection = connections.get(key)
  if (connection?.client?.usable) return connection as Connection & { client: ImapFlow }
  if (!connection || (!connection.opening && !connection.client?.usable)) {
    const failed = failures.get(account.id)
    if (failed && failed.until > Date.now()) throw failed.error
    const fresh: Connection = { client: null, opening: null, busy: connection?.busy ?? 0, usedAt: Date.now() }
    connections.set(key, fresh)
    fresh.opening = open(account, lane)
      .then((client) => {
        fresh.client = client
        client.on('close', () => {
          if (connections.get(key) === fresh && !fresh.busy) connections.delete(key)
        })
        return client
      })
      .catch((error) => {
        if (connections.get(key) === fresh) connections.delete(key)
        throw error
      })
      .finally(() => (fresh.opening = null))
    connection = fresh
  }
  await connection.opening
  return connection as Connection & { client: ImapFlow }
}

/** Runs some work on a live connection, once more on a new one if the old one had silently died. */
export async function withClient<T>(account: AccountRow, lane: Lane, work: (client: ImapFlow) => Promise<T>, options: { retry?: boolean } = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const connection = await connect(account, lane)
    connection.busy++
    try {
      return await work(connection.client)
    } catch (error) {
      if (error instanceof AppError) throw error
      if (attempt === 0 && options.retry !== false && (isConnectionLoss(error) || !connection.client.usable)) continue
      throw mailError(error, account, { host: account.imap_host, port: account.imap_port }, 'incoming')
    } finally {
      connection.busy--
      connection.usedAt = Date.now()
    }
  }
}

export async function withFolder<T>(account: AccountRow, lane: Lane, path: string, work: (client: ImapFlow) => Promise<T>, options: { readOnly?: boolean; retry?: boolean } = {}): Promise<T> {
  return withClient(
    account,
    lane,
    async (client) => {
      const lock = await client.getMailboxLock(path, { readOnly: options.readOnly ?? false, acquireTimeout: 45_000 })
      try {
        return await work(client)
      } finally {
        lock.release()
      }
    },
    options,
  )
}

export async function closeConnections(accountId: number): Promise<void> {
  for (const lane of ['work', 'watch'] as const) {
    const key = keyOf(accountId, lane)
    const connection = connections.get(key)
    if (!connection) continue
    connections.delete(key)
    const client = connection.client ?? (await connection.opening?.catch(() => null))
    client?.close()
  }
}

export async function closeAllConnections(): Promise<void> {
  const clients = [...connections.values()].map((c) => c.client)
  connections.clear()
  for (const client of clients) client?.close()
}
