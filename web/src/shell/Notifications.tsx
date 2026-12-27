import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { BellIcon, BellSimpleSlashIcon } from '@phosphor-icons/react'
import type { Notification } from '@shared/types'
import { api } from '@/lib/api'
import { ago } from '@/lib/format'
import { queries } from '@/lib/query'
import { currentMe, setMe, useMe } from '@/lib/session'
import { Bones, Button, Empty, IconButton, openMenu, Problem } from '@/ui'
import { closeDrawer } from './Panel'

export function Bell() {
  const unread = useMe().unreadNotifications
  return (
    <IconButton label={unread ? `Notifications, ${unread} new` : 'Notifications'} className={unread ? 'badge-dot' : ''} aria-haspopup="dialog" onClick={(e) => openMenu(e.currentTarget, (close) => <Notices close={close} />, { label: 'Notifications' })}>
      <BellIcon size={20} />
    </IconButton>
  )
}

function Notices({ close }: { close: () => void }) {
  const navigate = useNavigate()
  const { data, error, refetch } = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<Notification[]>('/notifications') })
  useEffect(() => {
    if (!data?.some((n) => !n.read)) return
    const me = currentMe()
    if (me) setMe({ ...me, unreadNotifications: 0 })
    void api.post('/notifications/read').catch(() => {})
  }, [data])
  const clear = async () => {
    queries.setQueryData(['notifications'], [])
    await api.delete('/notifications').catch(() => void refetch())
  }
  return (
    <div style={{ width: 'min(330px, calc(100vw - 34px))' }}>
      <div className="row" style={{ justifyContent: 'space-between', padding: '4px 4px 6px 11px', minHeight: 37 }}>
        <h3>Notifications</h3>
        {data && data.length > 0 && <Button size="s" kind="quiet" onClick={() => void clear()}>Clear all</Button>}
      </div>
      {error ? <Problem error={error} retry={() => void refetch()} /> : !data ? <div style={{ padding: 12 }}><Bones rows={3} /></div> : null}
      {data?.length === 0 && <Empty icon={<BellSimpleSlashIcon size={30} />} title="Nothing new">Approvals and problems with your mailboxes show up here.</Empty>}
      {data?.map((n) => (
        <button
          key={n.id} type="button" className="menu-item" style={{ alignItems: 'flex-start' }}
          onClick={() => { close(); closeDrawer(); if (n.link) void navigate(n.link) }}
        >
          <span className="dot" style={{ marginTop: 6, background: n.read ? 'transparent' : 'var(--accent)' }} />
          <span className="col grow">
            <span style={{ fontWeight: 580 }}>{n.title}</span>
            {n.body && <span className="dim small">{n.body}</span>}
            <span className="faint small">{ago(n.createdAt)}</span>
          </span>
        </button>
      ))}
    </div>
  )
}
