import { useEffect, useRef } from 'react'
import { useBlocker } from 'react-router'
import { useLeaveWarning } from '@/lib/hooks'
import { confirmAction } from '@/ui'

/** Asks before unsaved work is left behind. Setting the returned ref to true lets the next change of page through. */
export function useUnsaved(dirty: boolean, name: string) {
  const free = useRef(false)
  useLeaveWarning(dirty)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !free.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    void confirmAction({ title: 'Leave without saving?', body: `Your changes to ${name} will be lost.`, action: 'Leave', danger: true }).then((yes) => (yes ? blocker.proceed() : blocker.reset()))
  }, [blocker, name])
  return free
}
