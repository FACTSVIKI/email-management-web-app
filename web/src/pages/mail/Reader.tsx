import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { ArchiveIcon, ArrowBendDoubleUpLeftIcon, ArrowBendUpLeftIcon, ArrowBendUpRightIcon, ArrowLeftIcon, CaretDownIcon, CaretUpIcon, DotsThreeVerticalIcon, DownloadSimpleIcon, EnvelopeSimpleIcon, FileCodeIcon, FolderSimpleIcon, FolderSimplePlusIcon, ImageIcon, PencilSimpleIcon, PrinterIcon, ProhibitIcon, StarIcon, TrashIcon, TrayIcon } from '@phosphor-icons/react'
import type { Address, Attachment, MailSummary, MessageDetail } from '@shared/types'
import { api } from '@/lib/api'
import { answer, write } from '@/lib/compose'
import { download } from '@/lib/files'
import { fullDate, listDate, nameOf, plural, size } from '@/lib/format'
import { useCommand, useKeys } from '@/lib/hooks'
import { KIND_ICONS, kindOf } from '@/lib/kinds'
import { act, mailKeys, type MailAction, type Place } from '@/lib/mail'
import { savePreferences, useMe } from '@/lib/session'
import { useTitle } from '@/lib/site'
import { Avatar, Bones, Button, IconButton, Notice, once, openMenu, Problem, Tick, toastError } from '@/ui'
import { saveToFiles } from '@/parts/PlacePicker'
import { openViewer, type ViewItem } from '@/parts/Viewer'
import { Panel } from '@/shell/Panel'
import { MailFrame, printMessage } from './MailFrame'
import { discard, moveTargets } from './MessageList'

const useMessage = (id: number) => useQuery({ queryKey: mailKeys.message(id), queryFn: ({ signal }) => api.get<MessageDetail>(`/mail/messages/${id}`, undefined, signal), staleTime: 600_000 })
export const partUrl = (id: number, part: string) => `/api/mail/messages/${id}/attachments/${part}`

interface Props {
  id: number
  place: Place
  summary: MailSummary | undefined
  /** Closes the message, or goes on to the neighbor after it left the list. */
  close: () => void
  leave: () => void
  step: ((by: 1 | -1) => void) | null
  showBack: boolean
}

export function Reader({ id, place, summary, close, leave, step, showBack }: Props) {
  const me = useMe()
  const message = useMessage(id)
  const m = message.data
  // The tools stay where they are while the message below them changes, so that Next can be pressed several times in a row.
  const fresh = { id, remote: me.preferences.remoteImages === 'always', details: false }
  const [view, setView] = useState(fresh)
  if (view.id !== id) setView(fresh)
  const { remote, details } = view.id === id ? view : fresh
  useTitle(m?.subject || undefined)
  const seen = m?.seen
  useEffect(() => {
    if (seen === false) void act([id], 'read', { quiet: true })
    // Only opening a message marks it as read; marking it unread again has to stick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, seen === undefined])

  const inBin = m?.folderRole === 'trash'
  const go = (action: MailAction, folderId?: number) => { leave(); void act([id], action, { folderId }) }
  const remove = async () => {
    if (inBin) {
      if (await discard([id], true)) leave()
    } else go('trash')
  }
  const star = () => m && void act([id], m.flagged ? 'unstar' : 'star')
  const unread = () => { close(); void act([id], 'unread') }
  useKeys({
    r: (e) => { e.preventDefault(); void answer(id, 'reply') },
    a: (e) => { e.preventDefault(); void answer(id, 'replyAll') },
    f: (e) => { e.preventDefault(); void answer(id, 'forward') },
    e: () => go('archive'), '#': () => void remove(), Delete: () => void remove(), s: star, u: unread, Escape: close,
  }, Boolean(m))

  // Keys pressed in the message work as if it were part of the page.
  const passKey = (e: KeyboardEvent) => {
    const copy = new KeyboardEvent('keydown', { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, repeat: e.repeat, bubbles: true, cancelable: true })
    if (!document.dispatchEvent(copy)) e.preventDefault()
  }
  const print = () => m && printMessage({ subject: m.subject, from: line(m.from), to: m.to.map(line).join(', '), date: fullDate(m.date), html: m.html, text: m.text }, remote)
  useCommand('p', print, Boolean(m))

  const more = (e: { currentTarget: Element }) =>
    m && openMenu(e.currentTarget, [
      place.role !== 'inbox' && m.folderRole !== 'inbox' && { label: 'Move to inbox', icon: <TrayIcon size={18} />, onSelect: () => go('inbox') },
      m.folderRole !== 'spam' && { label: 'Mark as spam', icon: <ProhibitIcon size={18} />, onSelect: () => go('spam') },
      { label: 'Print', icon: <PrinterIcon size={18} />, onSelect: print },
      { label: 'Download message', icon: <DownloadSimpleIcon size={18} />, onSelect: () => download(`/api/mail/messages/${id}/raw`) },
      { label: 'View original', icon: <FileCodeIcon size={18} />, onSelect: () => openViewer([{ key: `original-${id}`, name: 'Original message', mime: 'text/plain', size: m.size, url: `/api/mail/messages/${id}/raw?view=1`, download: `/api/mail/messages/${id}/raw` }]) },
    ], { align: 'end', label: 'More' })

  return (
    <Panel aria-label="Message">
      <div className="reader-tools">
        {showBack && <IconButton label="Back" onClick={close}><ArrowLeftIcon size={21} /></IconButton>}
        <IconButton label="Archive" keys="E" disabled={!m} onClick={once(() => go('archive'))}><ArchiveIcon size={20} /></IconButton>
        <IconButton label={inBin ? 'Delete for good' : 'Move to bin'} keys="#" disabled={!m} onClick={once(remove)}><TrashIcon size={20} /></IconButton>
        <IconButton label="Mark as unread" keys="U" disabled={!m} onClick={unread}><EnvelopeSimpleIcon size={20} /></IconButton>
        <IconButton label="Move" disabled={!m} aria-haspopup="menu" onClick={(e) => m && openMenu(e.currentTarget, moveTargets(summary, m.accountId, m.folderId, (folderId) => go('move', folderId)), { label: 'Move' })}><FolderSimpleIcon size={20} /></IconButton>
        <IconButton label={m?.flagged ? 'Remove star' : 'Star'} keys="S" disabled={!m} onClick={once(star)}><StarIcon size={20} weight={m?.flagged ? 'fill' : 'regular'} className={m?.flagged ? 'starred' : ''} /></IconButton>
        <IconButton label="More" disabled={!m} aria-haspopup="menu" onClick={more}><DotsThreeVerticalIcon size={20} weight="bold" /></IconButton>
        <span className="grow" />
        {step && <IconButton label="Previous" keys="K" onClick={() => step(-1)}><CaretUpIcon size={19} /></IconButton>}
        {step && <IconButton label="Next" keys="J" onClick={() => step(1)}><CaretDownIcon size={19} /></IconButton>}
      </div>
      <div key={id} className="scroll">
        {message.error ? (
          <Problem error={message.error} retry={() => void message.refetch()} title="This message could not be opened" />
        ) : !m ? (
          <div className="reader-body" style={{ paddingTop: 10 }}><Bones rows={7} height={24} gap={18} /></div>
        ) : (
          <motion.article className="reader-body" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease: [0.2, 0.8, 0.2, 1] }}>
            <h2>{m.subject || '(no subject)'}</h2>
            <div className="sender">
              <Avatar name={m.from.name || m.from.email} size={38} />
              <div className="col grow">
                <div className="sender-line">
                  <strong className="cut">{nameOf(m.from)}</strong>
                  {m.fromVerified && <Tick size={18} label="Verified sender" />}
                  {m.from.name && <span className="faint cut">{m.from.email}</span>}
                </div>
                <button type="button" className="row dim small" style={{ gap: 4 }} aria-expanded={details} onClick={() => setView({ ...view, details: !details })}>
                  <span className="cut">to {recipients(m, summary)}</span>
                  <CaretDownIcon size={13} style={{ rotate: details ? '180deg' : '0deg', transition: 'rotate .2s' }} />
                </button>
              </div>
              <time className="faint small" dateTime={m.date} title={fullDate(m.date)}>{listDate(m.date)}</time>
            </div>
            <AnimatePresence initial={false}>
              {details && (
                <motion.dl className="details" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.08 } }}>
                  <People label="From" list={[m.from]} />
                  <People label="To" list={m.to} />
                  <People label="Cc" list={m.cc} />
                  <People label="Bcc" list={m.bcc} />
                  <People label="Reply to" list={m.replyTo} />
                  <dt>Date</dt><dd>{fullDate(m.date)}</dd>
                  <dt>Size</dt><dd>{size(m.size)}</dd>
                </motion.dl>
              )}
            </AnimatePresence>
            {m.attachments.length > 0 && <Attachments message={m} />}
            {m.hasRemoteContent && !remote && (
              <div style={{ marginBottom: 12 }}>
                <Notice icon={<ImageIcon size={20} />} action={<span className="row wrap"><Button size="s" onClick={() => setView({ ...view, remote: true })}>Show pictures</Button><Button size="s" kind="quiet" onClick={() => { setView({ ...view, remote: true }); void savePreferences({ remoteImages: 'always' }).catch(toastError) }}>Always</Button></span>}>
                  Pictures from the internet are hidden, so the sender can’t see that you opened this.
                </Notice>
              </div>
            )}
            {m.textOnly && (
              <div style={{ marginBottom: 12 }}>
                <Notice>This message is built in a way that can’t be shown safely, so here are only its words. The original is under More.</Notice>
              </div>
            )}
            <MailFrame html={m.html} text={m.text} remote={remote} title={m.subject || 'Message'} onKey={passKey} />
            <div className="reader-answer">
              {m.folderRole === 'drafts' ? (
                <Button kind="main" icon={<PencilSimpleIcon size={18} />} onClick={() => void answer(id, 'edit')}>Continue writing</Button>
              ) : (
                <>
                  <Button icon={<ArrowBendUpLeftIcon size={18} />} onClick={() => void answer(id, 'reply')}>Reply</Button>
                  {m.to.length + m.cc.length > 1 && <Button icon={<ArrowBendDoubleUpLeftIcon size={18} />} onClick={() => void answer(id, 'replyAll')}>Reply to all</Button>}
                  <Button icon={<ArrowBendUpRightIcon size={18} />} onClick={() => void answer(id, 'forward')}>Forward</Button>
                </>
              )}
            </div>
          </motion.article>
        )}
      </div>
    </Panel>
  )
}

const line = (a: Address) => (a.name ? `${a.name} <${a.email}>` : a.email)

function recipients(m: MessageDetail, summary: MailSummary | undefined): string {
  const own = new Set(summary?.accounts.map((a) => a.email))
  const all = [...m.to, ...m.cc, ...m.bcc]
  if (!all.length) return 'undisclosed recipients'
  const names = all.slice(0, 3).map((a) => (own.has(a.email) && (summary?.accounts.length ?? 0) < 2 ? 'me' : own.has(a.email) ? a.email : nameOf(a)))
  return names.join(', ') + (all.length > 3 ? ` and ${plural(all.length - 3, 'other')}` : '')
}

function People({ label, list }: { label: string; list: Address[] }) {
  if (!list.length) return null
  return (
    <>
      <dt>{label}</dt>
      <dd>{list.map((a, i) => <span key={a.email + i}>{i > 0 && ', '}<button type="button" className="link" style={{ fontWeight: 400 }} onClick={() => write({ to: [a] })}>{line(a)}</button></span>)}</dd>
    </>
  )
}

function Attachments({ message }: { message: MessageDetail }) {
  const files = message.attachments
  const url = (a: Attachment) => partUrl(message.id, a.part)
  const save = (a: Attachment) => saveToFiles([{ name: a.name, run: (space, folder) => api.post(`/mail/messages/${message.id}/attachments/${a.part}/save`, { space, folder }) }])
  const items: ViewItem[] = files.map((a) => ({
    key: a.part, name: a.name, mime: a.mime, size: a.size, url: `${url(a)}?inline=1`, download: url(a),
    menu: [{ label: 'Save to Files', icon: <FolderSimplePlusIcon size={18} />, onSelect: () => save(a) }],
  }))
  const saveAll = () => saveToFiles(files.map((a) => ({ name: a.name, run: (space, folder) => api.post(`/mail/messages/${message.id}/attachments/${a.part}/save`, { space, folder }) })))
  return (
    <div className="attachments">
      {files.map((a, i) => {
        const kind = kindOf(a)
        const Mark = KIND_ICONS[kind]
        return (
          <div key={a.part} className="attachment">
            <button type="button" onClick={() => openViewer(items, i)} aria-label={`Open ${a.name}`}>
              <span className="thumb">{kind === 'image' && a.size < 4_000_000 && !/heic|tiff/.test(a.mime) ? <img src={`${url(a)}?inline=1`} alt="" loading="lazy" /> : <Mark size={23} />}</span>
              <span className="col">
                <span className="cut" title={a.name}>{a.name}</span>
                <span className="faint small">{size(a.size)}</span>
              </span>
            </button>
            <IconButton
              label="Options" size="s" aria-haspopup="menu"
              onClick={(e) => openMenu(e.currentTarget, [{ label: 'Download', icon: <DownloadSimpleIcon size={18} />, onSelect: () => download(url(a), a.name) }, { label: 'Save to Files', icon: <FolderSimplePlusIcon size={18} />, onSelect: () => save(a) }], { align: 'end', label: a.name })}
            >
              <DotsThreeVerticalIcon size={18} weight="bold" />
            </IconButton>
          </div>
        )
      })}
      {files.length > 1 && (
        <div className="row">
          <Button size="s" kind="quiet" icon={<DownloadSimpleIcon size={17} />} onClick={() => download(`/api/mail/messages/${message.id}/attachments.zip`)}>Download all</Button>
          <Button size="s" kind="quiet" icon={<FolderSimplePlusIcon size={17} />} onClick={saveAll}>Save all</Button>
        </div>
      )}
    </div>
  )
}
