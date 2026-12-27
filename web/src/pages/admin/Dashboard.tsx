import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { motion } from 'motion/react'
import { Link } from 'react-router'
import { ArrowsInLineHorizontalIcon, ArrowsOutLineHorizontalIcon, ChartBarIcon, CheckIcon, EyeIcon, EyeSlashIcon, SlidersHorizontalIcon, TableIcon, WarningCircleIcon } from '@phosphor-icons/react'
import type { DashboardWidget } from '@shared/settings'
import type { AdminOverview, AdminVerification, Paged } from '@shared/types'
import { putSettings, saveSettings, useLabel, useSettings, type AllSettings } from '@/lib/admin'
import { api } from '@/lib/api'
import { ago, count, plural } from '@/lib/format'
import { queries } from '@/lib/query'
import { useTitle } from '@/lib/site'
import { Avatar, Bones, Button, Empty, IconButton, LinkButton, Modal, Notice, Problem, toastError } from '@/ui'
import { Sortable } from '@/ui/Sortable'
import { PROVIDER_NAMES } from '@/pages/settings/Mailboxes'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'
import { ActivityLine } from './events'
import { useOverview } from './AdminNav'
import { DayBars, DayTable, NamedBars } from './charts'
import { StatusTag } from './parts'

const NAMES: Record<string, string> = {
  totals: 'Totals', sent: 'Messages sent', signups: 'New users', verification: 'Waiting for the blue tick', providers: 'Mailboxes by service', users: 'Newest users', activity: 'Latest activity',
}

export default function Dashboard() {
  const label = useLabel('dashboard')
  useTitle(label)
  useScene()
  const { data, error, refetch } = useOverview()
  const settings = useSettings()
  const [arranging, setArranging] = useState(false)
  const widgets = settings.data?.site.dashboard
  return (
    <Panel>
      <PanelHead title={label}><Button kind="quiet" icon={<SlidersHorizontalIcon size={18} />} onClick={() => setArranging(true)} disabled={!widgets}>Arrange</Button></PanelHead>
      <div className="scroll">
        <div className="panel-body">
          {error || settings.error ? <Problem error={error ?? settings.error} retry={() => { void refetch(); void settings.refetch() }} /> : !data || !widgets ? <Bones rows={8} height={34} /> : (
            <>
              <Waiting totals={data.totals} />
              {widgets.some((w) => !w.hidden) ? (
                <div className="widgets">
                  {widgets.filter((w) => !w.hidden && NAMES[w.key]).map((w) => (
                    <motion.section key={w.key} layout="position" className="widget" data-wide={w.wide} transition={{ duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}>
                      <Widget name={w.key} data={data} />
                    </motion.section>
                  ))}
                </div>
              ) : <Empty title="Everything is hidden" action={<Button onClick={() => setArranging(true)}>Arrange</Button>}>Choose what this page shows.</Empty>}
            </>
          )}
        </div>
      </div>
      <Modal open={arranging} onClose={() => setArranging(false)} title="Arrange the dashboard" width={500}>{widgets && <Arrange widgets={widgets} />}</Modal>
    </Panel>
  )
}

/** People who can't go on until an administrator does something. */
function Waiting({ totals }: { totals: AdminOverview['totals'] }) {
  const { pendingUsers, pendingVerifications } = totals
  if (!pendingUsers && !pendingVerifications) return null
  return (
    <div className="col" style={{ gap: 8, marginBottom: 18 }}>
      {pendingUsers > 0 && <Notice tone="warn" action={<LinkButton size="s" to="/admin/users?status=pending">Look at them</LinkButton>}>{plural(pendingUsers, 'person is', 'people are')} waiting to be let in.</Notice>}
      {pendingVerifications > 0 && <Notice tone="warn" action={<LinkButton size="s" to="/admin/verification">Review</LinkButton>}>{plural(pendingVerifications, 'request')} for the blue tick {pendingVerifications === 1 ? 'is' : 'are'} waiting for an answer.</Notice>}
    </div>
  )
}

function Head({ name, children, to }: { name: string; children?: ReactNode; to?: string }) {
  return <header className="row"><h2 className="grow">{NAMES[name]}</h2>{children}{to && <Link className="link small" to={to}>Show all</Link>}</header>
}

/** A chart that can also be read as a table. */
function Daily({ name, data, one, many }: { name: string; data: AdminOverview['sent']; one: string; many?: string }) {
  const [table, setTable] = useState(false)
  return (
    <>
      <Head name={name}><IconButton size="s" label={table ? 'Show as a chart' : 'Show as a table'} onClick={() => setTable(!table)}>{table ? <ChartBarIcon size={18} /> : <TableIcon size={18} />}</IconButton></Head>
      <p className="dim small" style={{ marginBottom: 12 }}>{plural(data.reduce((sum, d) => sum + d.count, 0), one, many)} in the last {data.length} days</p>
      {table ? <DayTable data={data} title={NAMES[name]!} /> : <DayBars data={data} one={one} many={many} />}
    </>
  )
}

function Widget({ name, data }: { name: string; data: AdminOverview }) {
  switch (name) {
    case 'totals': return <Totals data={data} />
    case 'sent': return <Daily name="sent" data={data.sent} one="message" />
    case 'signups': return <Daily name="signups" data={data.signups} one="new user" />
    case 'verification': return <Requests />
    case 'providers': {
      const { ok, auth_error, error } = data.accountHealth
      const amounts = Object.fromEntries(data.providers.map((p) => [p.provider, p.count]))
      return (
        <>
          <Head name="providers" to="/admin/accounts" />
          <NamedBars data={(['gmail', 'yahoo', 'yandex', 'custom'] as const).map((p) => ({ name: PROVIDER_NAMES[p], count: amounts[p] ?? 0 }))} />
          <p className="row small dim" style={{ marginTop: 14 }}>
            {auth_error + error > 0 ? <><WarningCircleIcon size={17} weight="fill" color="var(--bad)" /><span>{plural(auth_error + error, 'mailbox needs', 'mailboxes need')} attention. <Link className="link" to="/admin/accounts?status=problem">Show</Link></span></>
              : ok > 0 ? <><CheckIcon size={16} weight="bold" color="var(--good)" />All of them are working.</> : 'Nobody has connected a mailbox yet.'}
          </p>
        </>
      )
    }
    case 'users':
      return (
        <>
          <Head name="users" to="/admin/users" />
          <ul className="lines">{data.recentUsers.map((u) => <li key={u.id}><Link to={`/admin/users/${u.id}`} className="line"><Avatar name={u.name} src={u.avatar} size={34} /><span className="col grow"><span className="cut">{u.name}</span><span className="faint small cut">{u.email}</span></span>{u.status === 'active' ? <span className="faint small">{ago(u.createdAt)}</span> : <StatusTag status={u.status} />}</Link></li>)}</ul>
        </>
      )
    case 'activity':
      return <><Head name="activity" to="/admin/activity" /><ul className="events">{data.recentActivity.map((entry) => <ActivityLine key={entry.id} entry={entry} when={ago} />)}</ul></>
    default: return null
  }
}

function Totals({ data: { totals, previous } }: { data: AdminOverview }) {
  const more = (now: number, before: number) => (now > before ? `${count(now - before)} more than 30 days ago` : 'Same as 30 days ago')
  const change = previous.sent30 ? Math.round(((totals.sent30 - previous.sent30) / previous.sent30) * 100) : null
  const figures = [
    { label: 'Users', value: totals.users, note: more(totals.users, previous.users), to: '/admin/users' },
    { label: 'Mailboxes', value: totals.accounts, note: more(totals.accounts, previous.accounts), to: '/admin/accounts' },
    { label: 'Messages sent in 30 days', value: totals.sent30, note: change === null ? 'None in the 30 days before' : change === 0 ? 'Same as the 30 days before' : `${Math.abs(change)}% ${change > 0 ? 'more' : 'fewer'} than before`, to: '/admin/data/sent' },
    { label: 'Blue ticks', value: totals.verified, note: totals.accounts ? `${Math.round((totals.verified / totals.accounts) * 100)}% of all mailboxes` : 'No mailboxes yet', to: '/admin/accounts?verified=yes' },
  ]
  return <div style={{ containerType: 'inline-size' }}><div className="figures">{figures.map((f) => <Link key={f.label} to={f.to}><span className="dim">{f.label}</span><strong>{count(f.value)}</strong><span className="faint small">{f.note}</span></Link>)}</div></div>
}

function Requests() {
  const { data } = useQuery({ queryKey: ['admin', 'waiting'], queryFn: () => api.get<Paged<AdminVerification>>('/admin/verifications', { status: 'pending' }) })
  return (
    <>
      <Head name="verification" to="/admin/verification" />
      {!data ? <Bones rows={3} height={34} /> : data.items.length ? (
        <ul className="lines">{data.items.slice(0, 6).map((r) => <li key={r.id}><Link to={`/admin/verification?request=${r.id}`} className="line"><span className="col grow"><span className="cut">{r.fullName}</span><span className="faint small cut">{r.accountEmail}</span></span><span className="faint small">{ago(r.createdAt)}</span></Link></li>)}</ul>
      ) : <p className="dim">Nobody is waiting for an answer.</p>}
    </>
  )
}

function Arrange({ widgets }: { widgets: DashboardWidget[] }) {
  const save = (dashboard: DashboardWidget[]) => {
    const before = queries.getQueryData<AllSettings>(['admin', 'settings'])!
    putSettings({ ...before, site: { ...before.site, dashboard } })
    void saveSettings({ dashboard }).catch((e) => { putSettings(before); toastError(e) })
  }
  const change = (key: string, values: Partial<DashboardWidget>) => save(widgets.map((w) => (w.key === key ? { ...w, ...values } : w)))
  return (
    <div className="col">
      <p className="dim" style={{ marginBottom: 12 }}>Drag to change the order. Every administrator sees the same dashboard.</p>
      <Sortable items={widgets} idOf={(w) => w.key} onOrder={save} label="Move">
        {(w, handle) => (
          <div className="row arrange" data-off={w.hidden}>
            {handle}
            <span className="grow cut">{NAMES[w.key] ?? w.key}</span>
            <IconButton size="s" on={w.wide} label={w.wide ? 'Make it half as wide' : 'Give it the whole width'} onClick={() => change(w.key, { wide: !w.wide })}>{w.wide ? <ArrowsInLineHorizontalIcon size={18} /> : <ArrowsOutLineHorizontalIcon size={18} />}</IconButton>
            <IconButton size="s" label={w.hidden ? 'Show' : 'Hide'} onClick={() => change(w.key, { hidden: !w.hidden })}>{w.hidden ? <EyeSlashIcon size={18} /> : <EyeIcon size={18} />}</IconButton>
          </div>
        )}
      </Sortable>
    </div>
  )
}
