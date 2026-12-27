import { useEffect } from 'react'
import type { LiveEvent, RecentEvents } from '@shared/types'
import { toast } from '@/ui'
import { api, signals } from './api'
import { nav } from './nav'
import { queries } from './query'
import { currentMe, refreshMe } from './session'
import { site, useSite } from './site'
import { plural } from './format'

/** New mail and other changes show up by themselves while the app is open. */
export function useLive() {
  const polling = useSite((s) => s.polling)
  useEffect(() => (polling ? ask() : listen()), [polling])
}

/** After a gap something may have been missed. */
const catchUp = () => void queries.invalidateQueries({ predicate: ({ queryKey }) => ['mail', 'notifications', 'verification'].includes(String(queryKey[0])) })

/** Over a connection that stays open, changes arrive the moment the server hears of them. */
function listen() {
  let source: EventSource
  let quiet = 0
  let lost = false
  const connect = () => {
    source = new EventSource('/api/events')
    source.onmessage = (e) => receive(JSON.parse(e.data) as LiveEvent)
    source.onopen = () => {
      if (lost) catchUp()
      lost = false
    }
    source.onerror = () => {
      lost = true
      if (source.readyState !== EventSource.CLOSED) return
      clearTimeout(quiet)
      quiet = window.setTimeout(() => {
        void refreshMe()
        connect()
      }, 5000)
    }
  }
  connect()
  return () => {
    clearTimeout(quiet)
    source.close()
  }
}

const EVERY = 8_000
const EVERY_HIDDEN = 60_000

/** Where connections can't stay open, the page asks for changes: every few seconds, and rarely while nobody looks at it. */
function ask() {
  let after = ''
  let timer = 0
  let extra: number[] = []
  let running = false
  let stopped = false
  const look = async () => {
    if (running || stopped) return
    running = true
    clearTimeout(timer)
    try {
      const { events, missed, next } = await api.get<RecentEvents>('/events/recent', { after })
      if (stopped) return
      after = next
      if (missed) catchUp()
      events.forEach(receive)
    } catch {
      // The next one may get through. When the session is over, the rest of the app has noticed by now.
    }
    running = false
    timer = window.setTimeout(look, document.hidden ? EVERY_HIDDEN : EVERY)
  }
  // What someone just did comes back from the mail server a moment later.
  signals.wrote = () => {
    extra.forEach(clearTimeout)
    extra = [1500, 4500].map((wait) => window.setTimeout(look, wait))
  }
  const back = () => document.hidden || void look()
  document.addEventListener('visibilitychange', back)
  addEventListener('online', back)
  void look()
  return () => {
    stopped = true
    signals.wrote = () => {}
    ;[timer, ...extra].forEach(clearTimeout)
    document.removeEventListener('visibilitychange', back)
    removeEventListener('online', back)
  }
}

/** Several changes in a row lead to one reload. */
const waiting = new Map<string, number>()
function reload(key: unknown[], delay = 250) {
  const name = JSON.stringify(key)
  clearTimeout(waiting.get(name))
  waiting.set(name, window.setTimeout(() => {
    waiting.delete(name)
    void queries.invalidateQueries({ queryKey: key })
  }, delay))
}

function receive(event: LiveEvent) {
  switch (event.type) {
    case 'mail.new': {
      reload(['mail', 'list'], 60)
      reload(['mail', 'summary'], 60)
      const [first, ...others] = event.messages
      if (first) announce(first.from, others.length ? `${first.subject || '(no subject)'} and ${plural(others.length, 'more message')}` : first.subject || '(no subject)', `/mail/inbox/${first.id}`)
      break
    }
    case 'mail.changed':
      reload(['mail', 'list'], 700)
      reload(['mail', 'summary'], 400)
      break
    case 'account.changed':
      reload(['mail', 'summary'])
      reload(['files', 'spaces'])
      reload(['verification'])
      break
    case 'notification':
      reload(['notifications'])
      if (currentMe()?.role === 'admin') reload(['admin'])
      void refreshMe()
      toast(event.title, event.link ? { action: { label: 'Open', run: () => nav.go(event.link!) } } : {})
      break
    case 'me.changed':
      void refreshMe()
  }
}

function announce(title: string, body: string, path: string) {
  if (!currentMe()?.preferences.desktopNotifications || !('Notification' in window) || Notification.permission !== 'granted') return
  if (document.visibilityState === 'visible') return
  try {
    const note = new Notification(title, { body, tag: path, icon: site().brand.logoUrl ?? '/favicon.svg' })
    note.onclick = () => {
      window.focus()
      nav.go(path)
      note.close()
    }
  } catch {
    // Phones only allow notifications from installed apps.
  }
}
