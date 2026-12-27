import { useEffect } from 'react'
import type { Me } from '@shared/types'
import { api } from '@/lib/api'
import { useEvent } from '@/lib/hooks'
import { queries } from '@/lib/query'
import { askLater, leaveUnsaved, setMe, useLost, useMe } from '@/lib/session'
import { Button, Modal, toast } from '@/ui'

/**
 * The session is over, but something on this page isn't saved yet. The page stays as it is, and goes on as soon as the
 * same person has signed in again in another tab. There, every way of signing in works.
 */
export function SignedOut() {
  const me = useMe()
  const lost = useLost((s) => s.lost)
  const look = useEvent(async () => {
    const now = (await api.get<{ me: Me | null }>('/auth/me')).me
    if (now?.id !== me.id || now.gate || !useLost.getState().lost) return
    useLost.setState({ lost: false })
    setMe(now)
    void queries.invalidateQueries()
    toast('You’re signed in again and can go on.', { tone: 'good' })
  })
  useEffect(() => {
    if (!lost) return
    const again = () => void look().catch(() => {})
    const timer = setInterval(again, 3000)
    addEventListener('focus', again)
    return () => {
      clearInterval(timer)
      removeEventListener('focus', again)
    }
  }, [lost, look])
  return (
    <Modal
      open={lost} onClose={askLater} title="You’ve been signed out" width={470}
      footer={
        <>
          <Button kind="quiet" onClick={leaveUnsaved}>Leave without saving</Button>
          <a className="btn" data-kind="main" href="/sign-in" target="_blank">Sign in again</a>
        </>
      }
    >
      <p className="dim">Something here isn’t saved yet, so this page stays as it is. The button opens a new tab: sign in there as {me.email}, then come back and go on.</p>
    </Modal>
  )
}
