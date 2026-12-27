import { useEffect, useMemo, useState } from 'react'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { EnvelopeSimpleOpenIcon, FileTextIcon, MagnifyingGlassIcon, PaperPlaneTiltIcon, StarIcon, TrashIcon, TrayIcon } from '@phosphor-icons/react'
import type { Draft, FolderRole, MessageListItem, MessagePage } from '@shared/types'
import { fromAddress, intoAddress } from '@/lib/address'
import { api } from '@/lib/api'
import { useBack } from '@/lib/back'
import { answer, openDraft } from '@/lib/compose'
import { useDebounced, useKeys, usePhone, useWide } from '@/lib/hooks'
import { act, mailKeys, placeOf, unreadIn, useSummary } from '@/lib/mail'
import { plural } from '@/lib/format'
import { queries } from '@/lib/query'
import { useMe } from '@/lib/session'
import { useTitle } from '@/lib/site'
import { Empty, Loading, Problem } from '@/ui'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'
import { FirstMailbox } from '@/pages/settings/FirstMailbox'
import { MessageList, type Filter } from './MessageList'
import { Reader } from './Reader'

const EMPTY: Partial<Record<FolderRole, [React.ReactNode, string, string]>> = {
  inbox: [<TrayIcon size={36} />, 'Your inbox is empty', 'New messages appear here by themselves.'],
  starred: [<StarIcon size={36} />, 'No starred messages', 'Star a message to find it again quickly.'],
  sent: [<PaperPlaneTiltIcon size={36} />, 'Nothing sent yet', 'Messages you send are kept here.'],
  drafts: [<FileTextIcon size={36} />, 'No drafts', 'Messages you start and don’t send wait here.'],
  trash: [<TrashIcon size={36} />, 'The bin is empty', 'Messages you delete go here first.'],
}

export default function Mail() {
  const params = useParams()
  const navigate = useNavigate()
  const [search, setSearch] = useSearchParams()
  const summary = useSummary()
  const { readingPane } = useMe().preferences
  const beside = useWide() && readingPane === 'right'
  const place = placeOf(params.place, summary.data)
  const openId = Number(params.message) || null
  const filter = (search.get('filter') ?? '') as Filter
  const [q, setQ] = useState(fromAddress(search.get('q')))
  const settledQ = useDebounced(q.trim(), 320)
  const [chosen, setChosen] = useState<Set<number>>(() => new Set())
  // On phones, Back first ends a search or a selection, as in other apps.
  const phone = usePhone()
  useBack(() => setQ(''), phone && !openId && Boolean(q))
  useBack(() => setChosen(new Set()), phone && !openId && chosen.size > 0)

  useTitle(place ? `${place.title}${place.role === 'inbox' && unreadIn(summary.data, 'inbox') ? ` (${unreadIn(summary.data, 'inbox')})` : ''}` : undefined)
  useScene({ tint: place?.account?.color ?? null })

  // The search and the selection belong to one place; another place starts clean.
  const placeKey = place?.key
  useEffect(() => {
    setChosen(new Set())
    setQ(fromAddress(new URLSearchParams(location.search).get('q')))
  }, [placeKey])
  useEffect(() => {
    if (fromAddress(search.get('q')) === settledQ) return
    setSearch((p) => { if (settledQ) p.set('q', intoAddress(settledQ)); else p.delete('q'); return p }, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settledQ])

  const view = useMemo(() => {
    const starredFilter = place?.params.filter ?? (settledQ ? undefined : filter || undefined)
    return { role: place?.params.role, folderId: place?.params.folderId, filter: settledQ ? undefined : starredFilter, q: settledQ || undefined }
  }, [place?.params.role, place?.params.folderId, place?.params.filter, filter, settledQ])
  const active = Boolean(place && summary.data?.accounts.length)
  const list = useInfiniteQuery({
    queryKey: mailKeys.list(view),
    queryFn: ({ pageParam, signal }) => api.get<MessagePage>('/mail/messages', { ...view, cursor: pageParam }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: active,
    placeholderData: (data, query) => ((query?.queryKey[2] as typeof view | undefined)?.folderId === view.folderId && (query?.queryKey[2] as typeof view | undefined)?.role === view.role ? keepPreviousData(data) : undefined),
  })
  const items = useMemo(() => {
    const seen = new Set<number>()
    return (list.data?.pages ?? []).flatMap((p) => p.items).filter((i) => !seen.has(i.id) && seen.add(i.id))
  }, [list.data])
  const ownDrafts = place?.role === 'drafts' && !place.folder && !settledQ
  const drafts = useQuery({ queryKey: ['mail', 'drafts'], queryFn: () => api.get<Draft[]>('/mail/drafts'), enabled: ownDrafts })

  const path = (id?: number | null) => ({ pathname: `/mail/${place?.key ?? 'inbox'}${id ? `/${id}` : ''}`, search: location.search })
  const open = (item: MessageListItem) => {
    if (place?.role === 'drafts') return void answer(item.id, 'edit')
    void navigate(path(item.id), { replace: Boolean(openId) && beside })
  }
  const close = () => void navigate(path(), { replace: true })
  const at = items.findIndex((i) => i.id === openId)
  const step = (by: 1 | -1) => {
    const next = items[openId ? at + by : 0]
    if (!next) return
    if (openId || beside) open(next)
    document.querySelector<HTMLElement>(`[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' })
  }
  /** After a message leaves the list, the next one opens beside it; on a phone the list comes back. */
  const leave = () => {
    const next = beside && at >= 0 ? (items[at + 1] ?? items[at - 1]) : undefined
    if (next) void navigate(path(next.id), { replace: true })
    else close()
  }
  useKeys({
    j: () => step(1), k: () => step(-1), ArrowDown: () => step(1), ArrowUp: () => step(-1),
    x: () => openId && setChosen((c) => { const n = new Set(c); if (!n.delete(openId)) n.add(openId); return n }),
    Escape: () => setChosen(new Set()),
    '#': () => { if (chosen.size && !openId) { void act([...chosen], 'trash'); setChosen(new Set()) } },
    e: () => { if (chosen.size && !openId) { void act([...chosen], 'archive'); setChosen(new Set()) } },
  }, active)

  // Has the next message ready before it is asked for.
  const nextId = at >= 0 ? items[at + 1]?.id : undefined
  useEffect(() => {
    if (!nextId) return
    const timer = setTimeout(() => void queries.prefetchQuery({ queryKey: mailKeys.message(nextId), queryFn: () => api.get(`/mail/messages/${nextId}`), staleTime: 600_000 }), 700)
    return () => clearTimeout(timer)
  }, [nextId])

  if (summary.isPending) return <Panel><Loading /></Panel>
  if (!summary.data) return <Panel><Problem error={summary.error} retry={() => void summary.refetch()} /></Panel>
  if (!summary.data.accounts.length) return <Panel><PanelHead title="Welcome" /><FirstMailbox /></Panel>
  if (!place) return <Navigate to="/mail/inbox" replace />

  const [icon, title, text] = (place.role && EMPTY[place.role]) || [<EnvelopeSimpleOpenIcon size={36} />, 'No messages here', '']
  const empty = settledQ ? (
    <Empty icon={<MagnifyingGlassIcon size={36} />} title="Nothing found">No message matches “{settledQ}”. Try fewer words, or part of an address.</Empty>
  ) : filter ? (
    <Empty icon={<EnvelopeSimpleOpenIcon size={36} />} title={filter === 'unread' ? 'No unread messages' : 'No starred messages here'} />
  ) : (
    <Empty icon={icon} title={title}>{text}</Empty>
  )
  return (
    <div className="mail-grid" data-single={!beside}>
      <MessageList
        place={place} summary={summary.data} openId={openId} covered={!beside && openId !== null} empty={empty}
        list={{
          items, problems: list.data?.pages[0]?.problems ?? [], loading: list.isPending || (ownDrafts && drafts.isPending), stale: list.isPlaceholderData || (q.trim() !== settledQ), error: list.error,
          more: list.hasNextPage, loadingMore: list.isFetchingNextPage, loadMore: () => void list.fetchNextPage(), retry: () => void (items.length ? list.fetchNextPage() : list.refetch()),
        }}
        drafts={ownDrafts ? (drafts.data ?? []) : []} onDraft={(d) => void openDraft(d.id)}
        q={q} setQ={setQ} filter={filter} setFilter={(f) => setSearch((p) => { if (f) p.set('filter', f); else p.delete('filter'); return p }, { replace: true })}
        chosen={chosen} choose={setChosen} onOpen={open}
      />
      {openId ? (
        <Reader id={openId} place={place} summary={summary.data} close={close} leave={leave} step={items.length > 1 ? step : null} showBack={!beside} />
      ) : (
        beside && (
          <Panel>
            <Empty icon={<EnvelopeSimpleOpenIcon size={40} />} title="Pick a message to read it here">
              {place.role === 'inbox' && unreadIn(summary.data, 'inbox') > 0 ? `You have ${plural(unreadIn(summary.data, 'inbox'), 'unread message')}.` : null}
            </Empty>
          </Panel>
        )
      )}
    </div>
  )
}
