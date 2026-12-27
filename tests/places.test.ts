import { describe, expect, it, vi } from 'vitest'
import { Places } from '../server/db/places.ts'

const soon = () => new Promise((resolve) => setTimeout(resolve, 1))

/** A server that lets in `limit` at a time, and people who each need it for a moment. */
async function visit(places: Places, limit: number, people: number) {
  let inside = 0, most = 0, refusals = 0, served = 0
  await Promise.all(
    Array.from({ length: people }, async () => {
      for (;;) {
        await places.enter()
        if (inside >= limit) {
          refusals++
          places.refused()
          places.leave()
          continue
        }
        most = Math.max(most, ++inside)
        await soon()
        inside--
        served++
        places.leave()
        return
      }
    }),
  )
  return { most, refusals, served }
}

describe('places for database connections', () => {
  it('lets in as many as allowed and serves everyone', async () => {
    expect(await visit(new Places(5), 99, 40)).toEqual({ most: 5, refusals: 0, served: 40 })
  })

  it('settles for fewer when the server refuses, without turning anyone away', async () => {
    const places = new Places(16)
    const first = await visit(places, 3, 60)
    expect(first.served).toBe(60)
    expect(first.most).toBe(3)
    // From then on it knows better.
    expect((await visit(places, 3, 60)).refusals).toBe(0)
  })

  it('always leaves one place', async () => {
    const places = new Places(4)
    for (let i = 0; i < 9; i++) {
      await places.enter()
      places.refused()
      places.leave()
    }
    expect((await visit(places, 1, 10)).served).toBe(10)
  })

  it('tries one more after a while', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const places = new Places(4, 60_000)
      await visit(places, 2, 20)
      expect((await visit(places, 99, 20)).most).toBe(2)
      vi.setSystemTime(Date.now() + 60_000)
      expect((await visit(places, 99, 20)).most).toBe(3)
      vi.setSystemTime(Date.now() + 60_000)
      expect((await visit(places, 99, 20)).most).toBe(4)
      vi.setSystemTime(Date.now() + 60_000)
      expect((await visit(places, 99, 20)).most).toBe(4)
    } finally {
      vi.useRealTimers()
    }
  })
})
