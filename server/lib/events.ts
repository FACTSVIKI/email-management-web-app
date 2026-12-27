import type { Response } from 'express'
import type { LiveEvent, RecentEvents } from '../../shared/types.ts'
import { randomToken } from './crypto.ts'

/**
 * Tells open pages about new mail and other changes. Usually over a connection that stays open; where polling is
 * switched on, the pages ask every few seconds instead, and what happened since the last time waits here for them.
 */
const streams = new Map<number, Set<Response>>()
interface Waiting { events: { number: number; event: LiveEvent }[]; since: number; gone?: NodeJS.Timeout }
const asking = new Map<number, Waiting>()
const listeners: ((userId: number, online: boolean) => void)[] = []

export const onPresence = (listener: (userId: number, online: boolean) => void) => void listeners.push(listener)
export const isOnline = (userId: number) => streams.has(userId) || asking.has(userId)
export const onlineUsers = () => [...new Set([...streams.keys(), ...asking.keys()])]

/** Runs a change to who is here, and says so when that made a difference. */
function noticing(userId: number, change: () => void): void {
  const before = isOnline(userId)
  change()
  if (isOnline(userId) !== before) for (const listener of listeners) listener(userId, !before)
}

export function subscribe(userId: number, res: Response): void {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
  res.write('retry: 4000\n\n')
  const mine = streams.get(userId) ?? new Set()
  mine.add(res)
  noticing(userId, () => streams.set(userId, mine))
  // A comment line every 25 seconds stops proxies from closing a quiet stream.
  const beat = setInterval(() => res.write(': \n\n'), 25_000)
  res.on('close', () => {
    clearInterval(beat)
    mine.delete(res)
    if (!mine.size && streams.get(userId) === mine) noticing(userId, () => streams.delete(userId))
  })
}

/* ---------- Pages that ask ---------- */

/** Pages in the background ask once a minute, so whoever has been silent for longer than this has left. */
const GONE_AFTER = 150_000
const KEEP = 200
// Numbers start again with every start of the app. This tells the old ones from the new ones.
const start = randomToken(6)
let count = 0

const forget = (userId: number) =>
  noticing(userId, () => {
    clearTimeout(asking.get(userId)?.gone)
    asking.delete(userId)
  })

/** What happened since a page asked the last time. `missed` means that some of it may be unknown here. */
export function recent(userId: number, after: string): RecentEvents {
  const known = asking.get(userId)
  clearTimeout(known?.gone)
  const mine: Waiting = known ?? { events: [], since: count }
  mine.gone = setTimeout(() => forget(userId), GONE_AFTER).unref()
  if (!known) noticing(userId, () => asking.set(userId, mine))
  const [from, number] = after.split('-')
  const seen = from === start ? Number(number) : -1
  return {
    events: seen >= 0 ? mine.events.filter((e) => e.number > seen).map((e) => e.event) : [],
    missed: after !== '' && !(seen >= mine.since),
    next: `${start}-${count}`,
  }
}

export function publish(userId: number, event: LiveEvent): void {
  for (const res of streams.get(userId) ?? []) res.write(`data: ${JSON.stringify(event)}\n\n`)
  const mine = asking.get(userId)
  if (!mine) return
  mine.events.push({ number: ++count, event })
  if (mine.events.length > KEEP) mine.since = mine.events.shift()!.number
}

/** Ends a person's connections, when their account is suspended or removed. */
export function disconnect(userId: number): void {
  for (const res of streams.get(userId) ?? []) res.end()
  forget(userId)
}
