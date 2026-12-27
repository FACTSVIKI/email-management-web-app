import { tooMany } from './errors.ts'

const buckets = new Map<string, { count: number; resetAt: number }>()
setInterval(() => {
  const now = Date.now()
  for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key)
}, 60_000).unref()

/** Counts one attempt and refuses once `limit` is passed inside the window. */
export function limit(key: string, max: number, windowSeconds: number): void {
  const now = Date.now()
  const bucket = buckets.get(key)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 })
    return
  }
  if (bucket.count >= max) throw tooMany((bucket.resetAt - now) / 1000)
  bucket.count++
}

/** Forgets earlier attempts, after a successful sign-in for example. */
export const clearLimit = (key: string) => void buckets.delete(key)
