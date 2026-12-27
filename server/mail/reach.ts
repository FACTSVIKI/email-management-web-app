import dns from 'node:dns'
import tls from 'node:tls'
import nodemailer from 'nodemailer'
import type { Reach, ServerSettings } from '../../shared/types.ts'
import { CERTIFICATE, otherWay, presets } from './providers.ts'

/**
 * Finds out whether this server may talk to the big mail services at all. Many hosting companies block that, and it is
 * better to know before anyone types a password. Runs before there are settings, so nothing here may load them.
 */
const PATIENCE = 8000
type Outcome = 'open' | 'closed' | 'replaced'

/** A certificate for another name means that a different server took the call, usually the hosting company's own. */
function judge(error: unknown): Outcome {
  const { code, originalCode } = error as { code?: string; originalCode?: string }
  return CERTIFICATE.test(originalCode ?? code ?? '') ? 'replaced' : 'closed'
}

/** The address of a server, looked up the way it is done for real connections. Left as it is when there is none, so that connecting fails. */
const find = (host: string) => dns.promises.lookup(host, { verbatim: false }).then((found) => found.address, () => host)

async function incoming({ host, port }: ServerSettings): Promise<Outcome> {
  const address = await find(host)
  return new Promise((resolve) => {
    const socket = tls.connect({ host: address, port, servername: host })
    const done = (outcome: Outcome) => {
      clearTimeout(timer)
      socket.destroy()
      resolve(outcome)
    }
    const timer = setTimeout(() => done('closed'), PATIENCE)
    socket.once('secureConnect', () => done('open'))
    socket.once('error', (error) => done(judge(error)))
  })
}

async function outgoing({ host, port, security }: ServerSettings): Promise<Outcome> {
  const transport = nodemailer.createTransport({ host: await find(host), tls: { servername: host }, port, secure: security === 'tls', requireTLS: security === 'starttls', connectionTimeout: PATIENCE, greetingTimeout: PATIENCE, socketTimeout: PATIENCE })
  try {
    await transport.verify()
    return 'open'
  } catch (error) {
    return judge(error)
  } finally {
    transport.close()
  }
}

let last: { at: number; result: Promise<Reach> } | null = null
/** Kept for a moment, so that reloading the page does not knock on the same doors again and again. */
export function checkReach(): Promise<Reach> {
  if (!last || Date.now() - last.at > 45_000) last = { at: Date.now(), result: check() }
  return last.result
}

async function check(): Promise<Reach> {
  const services = await Promise.all(
    Object.values(presets).map(async ({ label, imap, smtp }) => {
      const [receiving, ...sending] = await Promise.all([incoming(imap), outgoing(smtp), outgoing(otherWay(smtp)!)])
      return { name: label, imap: imap.host, smtp: smtp.host, receives: receiving === 'open', sends: sending.includes('open'), replaced: [receiving, ...sending].includes('replaced') }
    }),
  )
  return { ok: services.every((s) => s.receives && s.sends), replaced: services.some((s) => s.replaced && !(s.receives && s.sends)), services: services.map(({ replaced: _, ...service }) => service) }
}
