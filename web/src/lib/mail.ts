import { useQuery, type InfiniteData } from '@tanstack/react-query'
import type { Account, Folder, FolderRole, MailSummary, MessageDetail, MessageListItem, MessagePage } from '@shared/types'
import { toast, toastError } from '@/ui'
import { api } from './api'
import { plural } from './format'
import { queries } from './query'

export type MailAction = 'read' | 'unread' | 'star' | 'unstar' | 'archive' | 'trash' | 'spam' | 'inbox' | 'move' | 'delete'
type Pages = InfiniteData<MessagePage, string | null>

export const mailKeys = {
  summary: ['mail', 'summary'] as const,
  list: (view: object) => ['mail', 'list', view] as const,
  message: (id: number) => ['mail', 'message', id] as const,
}
export const useSummary = () => useQuery({ queryKey: mailKeys.summary, queryFn: () => api.get<MailSummary>('/mail/summary'), staleTime: 60_000 })
export const useAccounts = (): Account[] => useSummary().data?.accounts ?? []
export const reloadMail = () => queries.invalidateQueries({ queryKey: ['mail'] })
export const reloadSummary = () => queries.invalidateQueries({ queryKey: mailKeys.summary })

/* ---------- Places ---------- */

/** What the address bar calls a place: `inbox`, `sent`… across all mailboxes, or `f12` for one folder. */
export const ROLE_NAMES: Record<FolderRole, string> = { inbox: 'Inbox', starred: 'Starred', sent: 'Sent', drafts: 'Drafts', archive: 'Archive', all: 'All mail', spam: 'Spam', trash: 'Bin' }
export const ROLE_ORDER: FolderRole[] = ['inbox', 'starred', 'sent', 'drafts', 'archive', 'all', 'spam', 'trash']

export interface Place {
  key: string
  title: string
  role: FolderRole | null
  folder: Folder | null
  account: Account | null
  params: { role?: FolderRole; folderId?: number; filter?: 'starred' }
}

export const folderTitle = (folder: Folder) => (folder.role ? ROLE_NAMES[folder.role] : folder.name)

export function placeOf(key: string | undefined, summary: MailSummary | undefined): Place | null {
  const folderId = key?.match(/^f(\d+)$/)?.[1]
  if (folderId) {
    const folder = summary?.folders.find((f) => f.id === Number(folderId))
    if (!folder) return null
    return { key: key!, title: folderTitle(folder), role: folder.role, folder, account: summary!.accounts.find((a) => a.id === folder.accountId) ?? null, params: { folderId: folder.id } }
  }
  const role = (key || 'inbox') as FolderRole
  if (!(role in ROLE_NAMES)) return null
  const only = summary?.accounts.length === 1 ? summary.accounts[0]! : null
  const title = role === 'inbox' && !only ? 'All inboxes' : ROLE_NAMES[role]
  return { key: role, title, role, folder: null, account: null, params: role === 'starred' ? { filter: 'starred' } : { role } }
}

/** Unread mail in a place: one folder, or the same folder of every mailbox. */
export function unreadIn(summary: MailSummary | undefined, role: FolderRole): number {
  return summary?.folders.filter((f) => f.role === role).reduce((sum, f) => sum + f.unread, 0) ?? 0
}

/* ---------- Changing messages ---------- */

const eachList = (change: (page: MessagePage) => MessagePage) =>
  queries.setQueriesData<Pages>({ queryKey: ['mail', 'list'] }, (data) => data && { ...data, pages: data.pages.map(change) })

function findMessages(ids: Set<number>): MessageListItem[] {
  const found = new Map<number, MessageListItem>()
  for (const [, data] of queries.getQueriesData<Pages>({ queryKey: ['mail', 'list'] }))
    for (const page of data?.pages ?? []) for (const item of page.items) if (ids.has(item.id)) found.set(item.id, item)
  for (const id of ids) {
    const open = queries.getQueryData<MessageDetail>(mailKeys.message(id))
    if (open && !found.has(id)) found.set(id, open)
  }
  return [...found.values()]
}

function changeUnread(items: MessageListItem[], by: 1 | -1) {
  queries.setQueryData<MailSummary>(mailKeys.summary, (summary) => {
    if (!summary) return summary
    const change = new Map<number, number>()
    for (const item of items) change.set(item.folderId, (change.get(item.folderId) ?? 0) + by)
    return { ...summary, folders: summary.folders.map((f) => (change.has(f.id) ? { ...f, unread: Math.max(0, f.unread + change.get(f.id)!) } : f)) }
  })
}

const DONE: Partial<Record<MailAction, string>> = { archive: 'archived', trash: 'moved to the bin', spam: 'marked as spam', inbox: 'moved to the inbox', move: 'moved', delete: 'deleted for good' }

/** Shows the change right away, then does it. If the mail server refuses, everything goes back. */
export async function act(ids: number[], action: MailAction, options: { folderId?: number; quiet?: boolean } = {}): Promise<boolean> {
  if (!ids.length) return false
  const chosen = new Set(ids)
  const before = queries.getQueriesData({ queryKey: ['mail'] })
  await queries.cancelQueries({ queryKey: ['mail', 'list'] })
  const items = findMessages(chosen)
  const flag = ({ read: { seen: true }, unread: { seen: false }, star: { flagged: true }, unstar: { flagged: false } } as Partial<Record<MailAction, Partial<MessageListItem>>>)[action]
  if (flag) {
    if ('seen' in flag) changeUnread(items.filter((i) => i.seen !== flag.seen), flag.seen ? -1 : 1)
    eachList((page) => ({ ...page, items: page.items.map((i) => (chosen.has(i.id) ? { ...i, ...flag } : i)) }))
    for (const id of ids) queries.setQueryData<MessageDetail>(mailKeys.message(id), (m) => m && { ...m, ...flag })
  } else {
    changeUnread(items.filter((i) => !i.seen), -1)
    eachList((page) => ({ ...page, items: page.items.filter((i) => !chosen.has(i.id)) }))
  }
  try {
    const { from } = await api.post<{ from: { id: number; folderId: number }[]; permanent: boolean }>('/mail/actions', { ids, action, folderId: options.folderId })
    if (!flag && !options.quiet) {
      const text = `${plural(ids.length, 'message')} ${DONE[action]}.`
      toast(text, from.length ? { action: { label: 'Undo', run: () => void undo(from) } } : {})
    }
    return true
  } catch (error) {
    for (const [key, data] of before) queries.setQueryData(key, data)
    toastError(error)
    return false
  } finally {
    if (!flag) void reloadMail()
  }
}

async function undo(items: { id: number; folderId: number }[]) {
  try {
    await api.post('/mail/restore', { items })
    toast('Put back.')
  } catch (error) {
    toastError(error)
  } finally {
    void reloadMail()
  }
}
