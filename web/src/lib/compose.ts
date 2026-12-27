import { create } from 'zustand'
import type { Address, Draft, ReplyContext, Template, Upload } from '@shared/types'
import { toastError } from '@/ui'
import { api } from './api'

/** What a new message starts with. */
export interface ComposeSeed {
  draftId?: number
  accountId?: number | null
  to?: Address[]
  cc?: Address[]
  bcc?: Address[]
  subject?: string
  html?: string
  attachments?: Upload[]
  reply?: ReplyContext | null
  /** Filled in and placed in the message as soon as the window is open. */
  template?: Template
  /** The text is already complete, so no signature is added. */
  complete?: boolean
  /** The window was closed before this could be saved, so that still has to happen. */
  unsaved?: boolean
}

export const useCompose = create<{ seed: ComposeSeed | null; waiting: boolean; key: number }>(() => ({ seed: null, waiting: false, key: 0 }))

let opened = -Infinity
/** A double click asks for one window, not for two. */
const twice = () => {
  const before = opened
  opened = performance.now()
  return opened - before < 400
}
export function write(seed?: ComposeSeed) {
  if (twice() && !seed) return
  useCompose.setState((s) => ({ seed: seed ?? {}, waiting: false, key: s.key + 1 }))
}
export const closeCompose = () => useCompose.setState({ seed: null, waiting: false })

/** Opens the window at once and fills it when the server has read the message being answered. */
export async function answer(id: number, mode: 'reply' | 'replyAll' | 'forward' | 'edit') {
  if (twice()) return
  const key = useCompose.getState().key + 1
  useCompose.setState({ seed: null, waiting: true, key })
  try {
    const seed = await api.post<Omit<Draft, 'id' | 'updatedAt'>>('/mail/start', { id, mode, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
    if (useCompose.getState().key === key) useCompose.setState({ seed: { ...seed, complete: mode === 'edit' }, waiting: false })
  } catch (error) {
    if (useCompose.getState().key === key) closeCompose()
    toastError(error)
  }
}

export async function openDraft(id: number) {
  if (twice()) return
  const key = useCompose.getState().key + 1
  useCompose.setState({ seed: null, waiting: true, key })
  try {
    const draft = await api.get<Draft>(`/mail/drafts/${id}`)
    if (useCompose.getState().key === key) useCompose.setState({ seed: { ...draft, draftId: draft.id, complete: true }, waiting: false })
  } catch (error) {
    if (useCompose.getState().key === key) closeCompose()
    toastError(error)
  }
}
