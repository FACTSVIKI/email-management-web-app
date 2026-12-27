import type { Address, ReplyContext } from '@shared/types'
import { dismissToast, toast } from '@/ui'
import { api, ApiError, messageOf } from './api'
import { openDraft } from './compose'
import { plural } from './format'
import { reloadMail } from './mail'
import { queries } from './query'
import { beforeSignOut } from './session'

export interface Outgoing {
  accountId: number | null
  to: Address[]
  cc: Address[]
  bcc: Address[]
  subject: string
  html: string
  attachments: string[]
  reply: ReplyContext | null
}
interface Waiting { timer: number; go: () => Promise<void> }

const WAIT = 5000
const waiting = new Set<Waiting>()
addEventListener('beforeunload', (e) => waiting.size && e.preventDefault())
// Signing out sends what is still waiting at once.
beforeSignOut.add(() => Promise.all([...waiting].map((w) => (clearTimeout(w.timer), w.go()))))

/** The message is already saved as a draft, so whatever happens in these seconds, nothing is lost. */
export function sendSoon(message: Outgoing, draftId: number) {
  const reopen = () => void openDraft(draftId)
  const item: Waiting = {
    timer: 0,
    go: async () => {
      waiting.delete(item)
      dismissToast(note)
      const working = toast('Sending…', { busy: true, duration: Infinity })
      try {
        const { rejected } = await api.post<{ rejected: string[] }>('/mail/send', { ...message, draftId })
        if (rejected.length) toast(`Sent, but the mail server refused ${rejected.join(', ')}.`, { tone: 'bad', duration: 15_000 })
        else toast(`Sent to ${plural(message.to.length + message.cc.length + message.bcc.length, 'person', 'people')}.`, { tone: 'good' })
        void reloadMail()
        void queries.invalidateQueries({ queryKey: ['recipients'] })
      } catch (error) {
        const offline = error instanceof ApiError && error.code === 'offline'
        toast(`${offline ? 'Not sent, because the server could not be reached.' : `Not sent. ${messageOf(error)}`} The message is in Drafts.`, { tone: 'bad', duration: 30_000, action: { label: 'Open', run: reopen } })
        void reloadMail()
      } finally {
        dismissToast(working)
      }
    },
  }
  const note = toast('Message on its way.', {
    duration: WAIT + 200,
    action: {
      label: 'Undo',
      run: () => {
        clearTimeout(item.timer)
        waiting.delete(item)
        reopen()
      },
    },
  })
  item.timer = window.setTimeout(() => void item.go(), WAIT)
  waiting.add(item)
}
