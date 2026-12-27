import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    useCallback(
      (changed) => {
        const media = matchMedia(query)
        media.addEventListener('change', changed)
        return () => media.removeEventListener('change', changed)
      },
      [query],
    ),
    () => matchMedia(query).matches,
  )
}
/** Three panels side by side. */
export const useWide = () => useMedia('(min-width: 1100px)')
/** One thing at a time, with the bar at the bottom. */
export const usePhone = () => useMedia('(max-width: 759px)')

/** Always calls the newest version of a function, without re-running effects that use it. */
export function useEvent<A extends unknown[], R>(handler: (...args: A) => R): (...args: A) => R {
  const latest = useRef(handler)
  useLayoutEffect(() => {
    latest.current = handler
  })
  return useCallback((...args: A) => latest.current(...args), [])
}

export function useDebounced<T>(value: T, delay = 250): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}

/** Keyboard shortcuts that stay out of the way while someone is typing or a dialog is open. */
export function useKeys(keys: Record<string, (event: KeyboardEvent) => void>, active = true) {
  const latest = useEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
    // A held key repeats itself. That helps with moving through a list, but must not archive one message after the other.
    if (event.repeat && !/^(j|k|Arrow.*)$/.test(event.key)) return
    const target = event.target as HTMLElement
    if (target.closest?.('input,textarea,select,[contenteditable="true"],[role="menu"],[role="dialog"],.cm-editor')) return
    if (document.getElementById('app')?.inert) return
    keys[event.key]?.(event)
  })
  useEffect(() => {
    if (!active) return
    document.addEventListener('keydown', latest)
    return () => document.removeEventListener('keydown', latest)
  }, [active, latest])
}

const isCommand = (event: KeyboardEvent, letter: string) => (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === letter

/** Ctrl, or Command on a Mac, with a letter. Works wherever the cursor is, except in a dialog or a message being written. */
export function useCommand(letter: string, run: () => void, active = true) {
  const latest = useEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !isCommand(event, letter) || (event.target as Partial<Element>).closest?.('[role="dialog"],.compose')) return
    event.preventDefault()
    run()
  })
  useEffect(() => {
    if (!active) return
    addEventListener('keydown', latest)
    return () => removeEventListener('keydown', latest)
  }, [active, latest])
}

/** Keys pressed inside a frame never reach the page around it. This hands such a command on. */
export function passOn(event: KeyboardEvent, letter: string) {
  if (event.defaultPrevented || !isCommand(event, letter)) return
  const taken = !dispatchEvent(new KeyboardEvent('keydown', { key: letter, ctrlKey: true, cancelable: true }))
  // Nobody wants a copy of the web page itself, which is what the browser would offer to save.
  if (taken || letter === 's') event.preventDefault()
}

/** Calls back whenever the element comes near the visible part of the page. */
export function useNearby<E extends Element>(onNearby: () => void, active = true, margin = '600px') {
  const element = useRef<E>(null)
  const call = useEvent(onNearby)
  useEffect(() => {
    if (!active || !element.current) return
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && call(), { rootMargin: margin })
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [active, call, margin])
  return element
}

/** Holding a finger on something selects it, as people expect on phones. */
export function useLongPress<K>(run: (key: K) => void) {
  const latest = useEvent(run)
  const timer = useRef(0)
  const fired = useRef(false)
  const stop = () => clearTimeout(timer.current)
  return (key: K) => ({
    onTouchStart: () => {
      fired.current = false
      stop()
      timer.current = window.setTimeout(() => { fired.current = true; navigator.vibrate?.(12); latest(key) }, 420)
    },
    onTouchMove: stop,
    onTouchEnd: stop,
    onTouchCancel: stop,
    onClickCapture: (e: MouseEvent) => {
      if (!fired.current) return
      fired.current = false
      e.preventDefault()
      e.stopPropagation()
    },
    // Android also reports a held finger as a right click, which would open a menu on top.
    onContextMenuCapture: (e: MouseEvent) => {
      if ((e.nativeEvent as PointerEvent).pointerType !== 'touch') return
      e.preventDefault()
      e.stopPropagation()
    },
  })
}

export function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob) return setUrl(null)
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url
}

/** Everything on the page that could be lost with it. Each entry tells whether that is so at the moment. */
export const unsaved = new Set<() => boolean>()

export function useUnsavedWork(still: () => boolean) {
  const latest = useEvent(still)
  useEffect(() => {
    unsaved.add(latest)
    return () => void unsaved.delete(latest)
  }, [latest])
}

/** Warns before the tab is closed or reloaded while something is unsaved. */
export function useLeaveWarning(active: boolean) {
  useUnsavedWork(() => active)
  useEffect(() => {
    if (!active) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [active])
}
