import { useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { ArchiveIcon, ArrowBendUpLeftIcon, ArrowClockwiseIcon, CheckSquareIcon, DotsThreeVerticalIcon, EnvelopeOpenIcon, EnvelopeSimpleIcon, FolderSimpleIcon, MagnifyingGlassIcon, PaperclipIcon, ProhibitIcon, StarIcon, TrashIcon, TrayIcon, XIcon } from '@phosphor-icons/react'
import type { Account, Draft, MailSummary, MessageListItem, MessagePage } from '@shared/types'
import { api } from '@/lib/api'
import { listDate, nameOf, plural } from '@/lib/format'
import { useLongPress, useNearby } from '@/lib/hooks'
import { act, folderTitle, reloadMail, ROLE_ORDER, type Place } from '@/lib/mail'
import { useMe } from '@/lib/session'
import { Avatar, Bones, Button, Check, confirmAction, IconButton, Notice, once, openMenu, Problem, Segments, Spinner, Tick, toast, toastError, type MenuEntry } from '@/ui'
import { Panel, PanelHead } from '@/shell/Panel'

export type Filter = '' | 'unread' | 'starred'
export interface ListState {
  items: MessageListItem[]
  problems: MessagePage['problems']
  loading: boolean
  stale: boolean
  error: unknown
  more: boolean
  loadingMore: boolean
  loadMore: () => void
  retry: () => void
}

interface Props {
  place: Place
  summary: MailSummary | undefined
  list: ListState
  drafts: Draft[]
  openId: number | null
  covered: boolean
  q: string
  setQ: (q: string) => void
  filter: Filter
  setFilter: (filter: Filter) => void
  chosen: Set<number>
  choose: (ids: Set<number>) => void
  onOpen: (item: MessageListItem) => void
  onDraft: (draft: Draft) => void
  empty: ReactNode
}

/** Asks first when the messages are already in the bin, because then they are gone for good. */
export async function discard(ids: number[], inBin: boolean): Promise<boolean> {
  if (!inBin) return act(ids, 'trash')
  const sure = await confirmAction({ title: `Delete ${plural(ids.length, 'message')} for good?`, body: 'Messages deleted from the bin can’t be brought back.', action: 'Delete for good', danger: true })
  return sure ? act(ids, 'delete') : false
}

const HAVE_ACTIONS = ['inbox', 'archive', 'spam', 'trash']
/** The folders a message can be moved to, inside the mailbox it belongs to. With `others`, only those without an action of their own. */
export function moveTargets(summary: MailSummary | undefined, accountId: number, from: number, move: (folderId: number) => void, others = false): MenuEntry[] {
  const folders = (summary?.folders ?? []).filter((f) => f.accountId === accountId && f.selectable && f.id !== from && !['starred', 'drafts', 'sent', 'all', ...(others ? HAVE_ACTIONS : [])].includes(f.role ?? ''))
  if (!folders.length) return others ? [] : [{ title: 'Move to' }, { label: 'No other folders', disabled: true }]
  const order = [...folders].sort((a, b) => (a.role ? ROLE_ORDER.indexOf(a.role) : 99) - (b.role ? ROLE_ORDER.indexOf(b.role) : 99) || a.name.localeCompare(b.name))
  return [{ title: 'Move to' }, ...order.map((f): MenuEntry => ({ label: folderTitle(f), icon: <FolderSimpleIcon size={18} />, onSelect: () => move(f.id) }))]
}

export function MessageList({ place, summary, list, drafts, openId, covered, q, setQ, filter, setFilter, chosen, choose, onOpen, onDraft, empty }: Props) {
  const { density } = useMe().preferences
  const [refreshing, setRefreshing] = useState(false)
  const [last, setLast] = useState<number | null>(null)
  const accounts = new Map(summary?.accounts.map((a) => [a.id, a]))
  const several = accounts.size > 1 && !place.account
  // Searches and stars cover many folders, so rows from outside the inbox say where they are.
  const folders = new Map(summary?.folders.filter((f) => f.role !== 'inbox' && f.role !== 'all' && f.id !== place.folder?.id).map((f) => [f.id, folderTitle(f)]))
  const inBin = place.role === 'trash'
  const end = useNearby<HTMLDivElement>(list.loadMore, list.more && !list.loadingMore && !list.error)

  const refresh = async () => {
    setRefreshing(true)
    try {
      const { problems } = await api.post<{ problems: MessagePage['problems'] }>('/mail/refresh', { ...(place.params.folderId ? { folderId: place.params.folderId } : { role: place.role ?? 'inbox' }) })
      await reloadMail()
      if (problems.length) toast(`${problems.length === 1 ? (accounts.get(problems[0]!.accountId)?.email ?? 'One mailbox') : plural(problems.length, 'mailbox', 'mailboxes')} could not be reached. ${problems[0]!.message}`, { tone: 'bad' })
    } catch (error) {
      toastError(error)
    } finally {
      setRefreshing(false)
    }
  }

  const pick = (item: MessageListItem, on: boolean, range: boolean) => {
    const next = new Set(chosen)
    const from = range && last !== null ? list.items.findIndex((i) => i.id === last) : -1
    const to = list.items.indexOf(item)
    const ids = from >= 0 ? list.items.slice(Math.min(from, to), Math.max(from, to) + 1).map((i) => i.id) : [item.id]
    for (const id of ids) if (on) next.add(id)
      else next.delete(id)
    setLast(item.id)
    choose(next)
  }

  const press = useLongPress((item: MessageListItem) => pick(item, !chosen.has(item.id), false))

  const ids = [...chosen]
  const items = list.items.filter((i) => chosen.has(i.id))
  const done = () => choose(new Set())

  const moreActions = (target: MessageListItem[], after: () => void): MenuEntry[] => {
    const targetIds = target.map((i) => i.id)
    const run = (action: Parameters<typeof act>[1]) => () => { void act(targetIds, action); after() }
    const unread = target.some((i) => !i.seen)
    const account = new Set(target.map((i) => i.accountId)).size === 1 ? target[0]!.accountId : null
    const folders = account === null ? [] : moveTargets(summary, account, target[0]!.folderId, (folderId) => { void act(targetIds, 'move', { folderId }); after() }, true)
    return [
      { label: unread ? 'Mark as read' : 'Mark as unread', icon: unread ? <EnvelopeOpenIcon size={18} /> : <EnvelopeSimpleIcon size={18} />, onSelect: run(unread ? 'read' : 'unread') },
      { label: target.every((i) => i.flagged) ? 'Remove star' : 'Star', icon: <StarIcon size={18} />, onSelect: run(target.every((i) => i.flagged) ? 'unstar' : 'star') },
      'line',
      place.role !== 'inbox' && { label: 'Move to inbox', icon: <TrayIcon size={18} />, onSelect: run('inbox') },
      place.role !== 'archive' && { label: 'Archive', icon: <ArchiveIcon size={18} />, onSelect: run('archive') },
      place.role !== 'spam' && { label: 'Mark as spam', icon: <ProhibitIcon size={18} />, onSelect: run('spam') },
      { label: inBin ? 'Delete for good' : 'Move to bin', icon: <TrashIcon size={18} />, danger: inBin, onSelect: () => void discard(targetIds, inBin).then((ok) => ok && after()) },
      ...(folders.length ? ['line' as const, ...folders] : []),
    ]
  }

  return (
    <Panel className="list-panel" data-covered={covered} data-choosing={chosen.size > 0} aria-label={place.title}>
      {chosen.size > 0 ? (
        <header className="panel-head">
          <IconButton label="Clear selection" onClick={done}><XIcon size={20} /></IconButton>
          <strong className="grow num">{chosen.size} selected</strong>
          <IconButton label="Archive" onClick={() => { void act(ids, 'archive'); done() }}><ArchiveIcon size={20} /></IconButton>
          <IconButton label={inBin ? 'Delete for good' : 'Move to bin'} onClick={() => void discard(ids, inBin).then((ok) => ok && done())}><TrashIcon size={20} /></IconButton>
          <IconButton label="More" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, moreActions(items, done), { align: 'end' })}><DotsThreeVerticalIcon size={20} weight="bold" /></IconButton>
        </header>
      ) : (
        <PanelHead title={place.title}>
          <IconButton label="Select all" onClick={() => choose(new Set(list.items.map((i) => i.id)))} disabled={!list.items.length}><CheckSquareIcon size={20} /></IconButton>
          <IconButton label="Refresh" onClick={() => void refresh()} disabled={refreshing}>{refreshing ? <Spinner size={19} /> : <ArrowClockwiseIcon size={20} />}</IconButton>
        </PanelHead>
      )}
      <div className="list-tools">
        <div className="with-icon" data-end={q ? 'true' : undefined}>
          <MagnifyingGlassIcon size={18} />
          <input className="input" type="text" data-search placeholder={place.account ? `Search ${place.title.toLowerCase()}` : 'Search all mail'} aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (q ? setQ('') : e.currentTarget.blur())} />
          {q && <IconButton label="Clear search" size="s" onClick={() => setQ('')}><XIcon size={17} /></IconButton>}
        </div>
        {!q && place.role !== 'starred' && place.role !== 'drafts' && (
          <Segments label="Show" value={filter} onChange={setFilter} options={[{ value: '', label: 'All' }, { value: 'unread', label: 'Unread' }, { value: 'starred', label: 'Starred' }]} />
        )}
      </div>
      <div className="scroll" style={{ opacity: list.stale ? 0.5 : 1, transition: 'opacity .15s' }} aria-busy={list.loading || list.stale}>
        {list.problems.length > 0 && (
          <div style={{ padding: '0 14px 10px' }}>
            <Notice tone="warn">
              {list.problems.map((p) => <p key={p.accountId}><strong>{accounts.get(p.accountId)?.email}</strong>: {p.message}</p>)}
            </Notice>
          </div>
        )}
        {drafts.map((d) => <DraftRow key={`d${d.id}`} draft={d} account={d.accountId ? accounts.get(d.accountId) : undefined} several={several} compact={density === 'compact'} open={() => onDraft(d)} />)}
        {list.items.map((item) => (
          <Row
            key={item.id} item={item} account={several ? accounts.get(item.accountId) : undefined} folder={q || place.role === 'starred' ? folders.get(item.folderId) : undefined} sent={place.role === 'sent' || place.role === 'drafts'} compact={density === 'compact'} open={item.id === openId} chosen={chosen.has(item.id)} choosing={chosen.size > 0} inBin={inBin}
            onOpen={() => onOpen(item)} onPick={(on, range) => pick(item, on, range)} hold={press(item)}
            onMenu={(e) => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }, moreActions(chosen.has(item.id) ? items : [item], chosen.has(item.id) ? done : () => {}), { label: 'Message' }) }}
          />
        ))}
        {list.loading ? (
          <div style={{ padding: '10px 18px' }}><Bones rows={9} height={52} gap={24} /></div>
        ) : list.error && !list.items.length ? (
          <Problem error={list.error} retry={list.retry} />
        ) : !list.items.length && !drafts.length ? (
          empty
        ) : (
          <div className="list-foot" ref={end}>{list.loadingMore ? <Spinner /> : list.error ? <Button size="s" onClick={list.retry}>Load more</Button> : null}</div>
        )}
      </div>
    </Panel>
  )
}

function Row({ item, account, folder, sent, compact, open, chosen, choosing, inBin, onOpen, onPick, hold, onMenu }: { item: MessageListItem; account: Account | undefined; folder: string | undefined; sent: boolean; compact: boolean; open: boolean; chosen: boolean; choosing: boolean; inBin: boolean; onOpen: () => void; onPick: (on: boolean, range: boolean) => void; hold: ReturnType<ReturnType<typeof useLongPress>>; onMenu: (e: MouseEvent) => void }) {
  const person = sent && item.to.length ? item.to[0]! : item.from
  const name = sent && item.to.length ? `To: ${item.to.map(nameOf).join(', ')}` : nameOf(item.from)
  const quick = (work: () => void) => (e: MouseEvent) => { e.stopPropagation(); once(work)(e) }
  return (
    <div
      className="message" role="button" tabIndex={0} data-id={item.id} data-unread={!item.seen} data-open={open} data-chosen={chosen} data-compact={compact}
      aria-label={`${item.seen ? '' : 'Unread. '}${name}. ${item.subject || 'No subject'}. ${listDate(item.date)}`}
      onClick={(e) => (e.shiftKey || e.ctrlKey || e.metaKey || choosing ? onPick(!chosen, e.shiftKey) : onOpen())}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen() } }}
      onContextMenu={onMenu} {...hold}
    >
      {account && <i className="corner" style={{ '--c': account.color } as CSSProperties} title={account.email} />}
      <span className="pick" onClick={(e) => { e.stopPropagation(); onPick(!chosen, e.shiftKey) }}>
        <Avatar name={person.name || person.email} size={compact ? 24 : 38} />
        <Check checked={chosen} onChange={(on, e) => onPick(on, e.shiftKey)} label={`Select ${item.subject || 'message'}`} />
      </span>
      <div className="col">
        <div className="who">
          <span className="name cut">{name}</span>
          {item.fromVerified && !sent && <Tick size={16} label="Verified sender" />}
          <time dateTime={item.date}>{listDate(item.date)}</time>
        </div>
        <div className="subject">
          {item.answered && <ArrowBendUpLeftIcon size={15} aria-label="Answered" />}
          <span className="cut grow">{item.subject || '(no subject)'}</span>
          {folder && <span className="faint small in-folder">{folder}</span>}
          {item.hasAttachments && <PaperclipIcon size={15} aria-label="Has attachments" />}
          {item.flagged && <StarIcon size={15} weight="fill" className="starred" aria-label="Starred" />}
        </div>
        {!compact && <div className="snippet cut">{item.snippet || ' '}</div>}
      </div>
      {!choosing && (
        <span className="quick">
          <IconButton size="s" tabIndex={-1} label={item.flagged ? 'Remove star' : 'Star'} onClick={quick(() => void act([item.id], item.flagged ? 'unstar' : 'star'))}><StarIcon size={17} weight={item.flagged ? 'fill' : 'regular'} className={item.flagged ? 'starred' : ''} /></IconButton>
          <IconButton size="s" tabIndex={-1} label={item.seen ? 'Mark as unread' : 'Mark as read'} onClick={quick(() => void act([item.id], item.seen ? 'unread' : 'read'))}>{item.seen ? <EnvelopeSimpleIcon size={17} /> : <EnvelopeOpenIcon size={17} />}</IconButton>
          <IconButton size="s" tabIndex={-1} label="Archive" onClick={quick(() => void act([item.id], 'archive'))}><ArchiveIcon size={17} /></IconButton>
          <IconButton size="s" tabIndex={-1} label={inBin ? 'Delete for good' : 'Move to bin'} onClick={quick(() => void discard([item.id], inBin))}><TrashIcon size={17} /></IconButton>
        </span>
      )}
    </div>
  )
}

function DraftRow({ draft, account, several, compact, open }: { draft: Draft; account: Account | undefined; several: boolean; compact: boolean; open: () => void }) {
  const people = [...draft.to, ...draft.cc, ...draft.bcc].map(nameOf).join(', ')
  const text = draft.html.replace(/<(style|title)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
  return (
    <div className="message" role="button" tabIndex={0} data-compact={compact} onClick={open} onKeyDown={(e) => e.key === 'Enter' && open()}>
      {several && account && <i className="corner" style={{ '--c': account.color } as CSSProperties} />}
      <span className="pick" style={{ pointerEvents: 'none' }}><Avatar name={people || '?'} size={compact ? 24 : 38} /></span>
      <div className="col">
        <div className="who">
          <span className="name cut">{people || 'No recipient yet'}</span>
          <time>{listDate(draft.updatedAt)}</time>
        </div>
        <div className="subject"><span className="cut grow">{draft.subject || '(no subject)'}</span>{draft.attachments.length > 0 && <PaperclipIcon size={15} />}</div>
        {!compact && <div className="snippet cut">{text || ' '}</div>}
      </div>
    </div>
  )
}
