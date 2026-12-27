import { useEffect } from 'react'
import { useEvent } from './hooks'

/*
 * Back closes what lies on top of the page before it leaves the page: a picture, a dialog, a menu, and on phones also
 * the message being written. While something is open, the history holds one extra step with the same address. Going back
 * from it closes the newest layer; once everything was closed in another way, the step is taken out again.
 *
 * The router never hears of the extra step, and its own changes wait until that step is gone, so that they land where
 * they belong. To hear of every move first, this file has to be loaded before the router is made.
 */

interface Entry { idx?: number; key?: string; extra?: true }
const entry = () => (history.state ?? {}) as Entry
const native = { push: history.pushState.bind(history), replace: history.replaceState.bind(history), go: history.go.bind(history) }

const layers: { close: () => void }[] = []
/** Where the page is, as far as this file knows. */
let at = entry()
/** What waits while the extra step is being taken out. */
let queue: (() => void)[] | null = null
/** The router itself is on its way to another entry. */
let moving = false

let timer = 0
/** A move is answered with an event. Should that ever stay out, everything goes on without it. */
const expect = (arrived: () => void) => {
  clearTimeout(timer)
  timer = window.setTimeout(arrived, 1000)
}

function settle() {
  if (queue || moving) return
  if (layers.length > 0 && !at.extra) {
    native.push({ ...history.state, extra: true }, '')
    at = entry()
  } else if (layers.length === 0 && at.extra) takeOut()
}

function takeOut() {
  queue = []
  expect(arrive)
  native.go(-1)
}
function arrive() {
  clearTimeout(timer)
  const waiting = queue ?? []
  queue = null
  waiting.forEach((run) => run())
  at = entry()
  settle()
}

addEventListener('popstate', (event) => {
  const before = at
  at = entry()
  const samePage = before.key === at.key && before.idx === at.idx
  if (queue) {
    if (samePage) event.stopImmediatePropagation()
    arrive()
  } else if (moving) {
    moving = false
    clearTimeout(timer)
    setTimeout(settle)
  } else if (samePage && before.extra !== at.extra) {
    event.stopImmediatePropagation()
    // Forward leads to a step whose layer is long closed; settling leaves it again.
    if (!at.extra) layers.at(-1)?.close()
    setTimeout(settle)
  } else {
    // Several steps at once, picked from the browser's list: whatever was open belongs to the page that is left.
    if (before.extra) [...layers].reverse().forEach((layer) => layer.close())
    setTimeout(settle)
  }
})

const waitsForStep = (change: History['pushState']): History['pushState'] => (...values) => {
  if (at.extra && !queue && !moving) takeOut()
  if (queue) return void queue.push(() => change(...values))
  change(...values)
  at = entry()
}
history.pushState = waitsForStep(native.push)
history.replaceState = waitsForStep(native.replace)
history.go = (by = 0) => {
  if (by === 0) return native.go()
  if (queue) return void queue.push(() => history.go(by))
  moving = true
  expect(() => {
    moving = false
    settle()
  })
  // The router doesn't count the extra step.
  native.go(at.extra && by < 0 ? by - 1 : by)
}

// A page that was reloaded with something open starts on the extra step, with nothing open.
settle()

/** While `open`, Back calls `close` instead of leaving the page. */
export function useBack(close: () => void, open = true) {
  const latest = useEvent(close)
  useEffect(() => {
    if (!open) return
    const layer = { close: latest }
    layers.push(layer)
    queueMicrotask(settle)
    return () => {
      layers.splice(layers.indexOf(layer), 1)
      queueMicrotask(settle)
    }
  }, [open, latest])
}
