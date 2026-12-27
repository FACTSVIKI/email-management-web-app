import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useLocation, useNavigate } from 'react-router'
import { ArchiveIcon, CaretRightIcon, DotsThreeIcon, FileTextIcon, FolderIcon, PaperPlaneTiltIcon, PlusIcon, ProhibitIcon, StackIcon, StarIcon, TrashIcon, TrayIcon, WarningIcon, type Icon } from '@phosphor-icons/react'
import type { Account, Folder, FolderRole, MailSummary } from '@shared/types'
import { folderTitle, ROLE_NAMES, ROLE_ORDER, unreadIn, useSummary } from '@/lib/mail'
import { Bones, Dot, FreeToLeave, IconButton, Tick } from '@/ui'
import { SideItem } from './SideItem'

export const ROLE_ICONS: Record<FolderRole, Icon> = { inbox: TrayIcon, starred: StarIcon, sent: PaperPlaneTiltIcon, drafts: FileTextIcon, archive: ArchiveIcon, all: StackIcon, spam: ProhibitIcon, trash: TrashIcon }
const MAIN: FolderRole[] = ['inbox', 'starred', 'sent', 'drafts']

export function MailNav() {
  const { data } = useSummary()
  const place = useLocation().pathname.match(/^\/mail\/([^/]+)/)?.[1] ?? 'inbox'
  const [more, setMore] = useState(() => ['archive', 'all', 'spam', 'trash'].includes(place))
  if (!data) return <div style={{ padding: 10 }}><Bones rows={5} /></div>
  const single = data.accounts.length === 1 ? data.accounts[0]! : null
  const rest = ROLE_ORDER.filter((r) => !MAIN.includes(r) && data.folders.some((f) => f.role === r))
  const line = (role: FolderRole) => {
    const Mark = ROLE_ICONS[role]
    return (
      <SideItem
        key={role} to={`/mail/${role}`} group="mail" on={place === role} icon={<Mark size={19} weight={place === role ? 'fill' : 'regular'} />}
        label={role === 'inbox' && !single && data.accounts.length ? 'All inboxes' : ROLE_NAMES[role]}
        count={role === 'inbox' ? unreadIn(data, 'inbox') : role === 'drafts' ? data.drafts : undefined}
      />
    )
  }
  return (
    <>
      {MAIN.map(line)}
      {(more || single) && rest.map(line)}
      {!single && rest.length > 0 && <SideItem group="mail" on={false} icon={more ? <CaretRightIcon size={19} style={{ rotate: '-90deg' }} /> : <DotsThreeIcon size={19} />} label={more ? 'Fewer folders' : 'More folders'} onClick={() => setMore(!more)} />}
      {single ? <OwnFolders account={single} summary={data} place={place} /> : <Mailboxes summary={data} place={place} />}
    </>
  )
}

/** With one mailbox, its own folders simply continue the list. */
function OwnFolders({ account, summary, place }: { account: Account; summary: MailSummary; place: string }) {
  const own = summary.folders.filter((f) => f.accountId === account.id && !f.role && f.selectable)
  return (
    <>
      {own.length > 0 && <div className="side-title">Folders</div>}
      {own.map((f) => <FolderLine key={f.id} folder={f} place={place} />)}
      <AddMailbox />
    </>
  )
}

const AddMailbox = () => <SideItem to="/settings/mailboxes?add=1" group="mail" on={false} icon={<PlusIcon size={19} />} label="Add a mailbox" />

function FolderLine({ folder, place }: { folder: Folder; place: string }) {
  const Mark = folder.role ? ROLE_ICONS[folder.role] : FolderIcon
  const key = `f${folder.id}`
  return <SideItem to={`/mail/${key}`} group="mail" on={place === key} icon={<Mark size={17} weight={place === key ? 'fill' : 'regular'} />} label={folderTitle(folder)} count={folder.role === 'inbox' || !folder.role ? folder.unread : undefined} />
}

function Mailboxes({ summary, place }: { summary: MailSummary; place: string }) {
  const navigate = useNavigate()
  const current = summary.folders.find((f) => `f${f.id}` === place)?.accountId
  const [open, setOpen] = useState<Record<number, boolean>>({})
  return (
    <>
      <div className="side-title">
        Mailboxes
        <IconButton label="Add a mailbox" size="s" onClick={() => void navigate('/settings/mailboxes?add=1')}><PlusIcon size={17} /></IconButton>
      </div>
      {!summary.accounts.length && <AddMailbox />}
      {summary.accounts.map((a) => {
        const folders = summary.folders.filter((f) => f.accountId === a.id && f.selectable)
        const inbox = folders.find((f) => f.role === 'inbox')
        const shown = open[a.id] ?? a.id === current
        const toggle = () => setOpen({ ...open, [a.id]: !shown })
        const sorted = [...ROLE_ORDER.flatMap((r) => folders.filter((f) => f.role === r && r !== 'inbox')), ...folders.filter((f) => !f.role)]
        return (
          <div key={a.id}>
            <SideItem
              to={inbox ? `/mail/f${inbox.id}` : '/settings/mailboxes'} group="mail" on={inbox ? place === `f${inbox.id}` : false} icon={<Dot color={a.color} />} count={inbox?.unread}
              label={<span className="row" style={{ gap: 5 }}><span className="cut" title={a.email}>{a.email}</span>{a.verified && <Tick size={15} />}</span>}
            >
              {a.status !== 'ok' && <WarningIcon size={17} weight="fill" color="var(--warn)" aria-label="Needs attention" />}
              {folders.length > 1 && (
                <span
                  className="fold" role="button" tabIndex={0} aria-label={shown ? `Hide folders of ${a.email}` : `Show folders of ${a.email}`} aria-expanded={shown} style={{ rotate: shown ? '90deg' : '0deg' }}
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggle() }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggle() } }}
                >
                  <CaretRightIcon size={14} weight="bold" />
                </span>
              )}
            </SideItem>
            <AnimatePresence initial={false}>
              {shown && (
                <motion.div className="side-sub" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}>
                  <FreeToLeave>{sorted.map((f) => <FolderLine key={f.id} folder={f} place={place} />)}</FreeToLeave>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )
      })}
    </>
  )
}
