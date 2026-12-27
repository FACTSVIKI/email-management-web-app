import { useQuery } from '@tanstack/react-query'
import { create } from 'zustand'
import type { Me, Preferences } from '@shared/types'
import { api, signals } from './api'
import { unsaved } from './hooks'
import { queries } from './query'

const key = ['me']

/** Whoever signs out on purpose starts at the inbox next time. When a session merely ran out, people return to the page they were on. */
export const leaving = { current: false }

/** Tells the other tabs when someone signs in or out here. They all share one session. */
const tabs = new BroadcastChannel('nightpost-session')
tabs.onmessage = () => void refreshMe()

export const currentMe = () => queries.getQueryData<Me | null>(key) ?? null
export const setMe = (me: Me | null) => {
  if (me) leaving.current = false
  if (me?.id !== currentMe()?.id) tabs.postMessage('changed')
  queries.setQueryData<Me | null>(key, me)
}
export const refreshMe = () => queries.invalidateQueries({ queryKey: key })

export const useSession = () =>
  useQuery({
    queryKey: key, staleTime: 300_000,
    queryFn: async () => {
      const before = currentMe()
      const { me } = await api.get<{ me: Me | null }>('/auth/me')
      // A page that was just opened may come from signing in with Google.
      if (!before && me) tabs.postMessage('changed')
      if (!before || me?.id === before.id) return me
      ended(me)
      return currentMe()
    },
  })

let known: Me | null = null
/** For screens that only exist after signing in. In the moment between signing out and going away, they keep the person they had. */
export function useMe(): Me {
  const { data } = useSession()
  if (data) known = data
  if (!known) throw new Error('This screen needs someone to be signed in.')
  return data ?? known
}

function forgetEverything() {
  queries.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' })
  setMe(null)
}

/** True while the session is over, but the page stays because something on it isn't saved yet. See shell/SignedOut.tsx. */
export const useLost = create<{ lost: boolean }>(() => ({ lost: false }))
let quietUntil = 0
export const askLater = () => {
  quietUntil = Date.now() + 30_000
  useLost.setState({ lost: false })
}

/** The session ended elsewhere or ran out, or someone else has signed in in another tab. */
function ended(now: Me | null = null) {
  if (currentMe() && [...unsaved].some((still) => still())) {
    if (Date.now() > quietUntil) useLost.setState({ lost: true })
  } else if (now) location.replace('/')
  else forgetEverything()
}
signals.signedOut = ended
export const leaveUnsaved = () => {
  useLost.setState({ lost: false })
  unsaved.clear()
  forgetEverything()
}
signals.gate = () => void refreshMe()

/** Things to finish before the session ends, such as mail that is about to leave. */
export const beforeSignOut = new Set<() => Promise<unknown>>()

export async function signOut() {
  await Promise.all([...beforeSignOut].map((work) => work().catch(() => {})))
  await api.post('/auth/logout').catch(() => {})
  leaving.current = true
  forgetEverything()
}

/** Changes a preference on screen at once, and saves it behind that. */
export async function savePreferences(changes: Partial<Preferences>) {
  const before = currentMe()
  if (!before) return
  setMe({ ...before, preferences: { ...before.preferences, ...changes } })
  try {
    setMe((await api.patch<{ me: Me }>('/me', { preferences: changes })).me)
  } catch (error) {
    setMe(before)
    throw error
  }
}
