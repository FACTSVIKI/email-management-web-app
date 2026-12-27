import { useQuery } from '@tanstack/react-query'
import { useLocation } from 'react-router'
import { AtIcon, ClockCounterClockwiseIcon, DatabaseIcon, GaugeIcon, GearSixIcon, LayoutIcon, PaintBrushIcon, SealCheckIcon, UsersIcon, type Icon } from '@phosphor-icons/react'
import type { AdminOverview } from '@shared/types'
import { api } from '@/lib/api'
import { useSite } from '@/lib/site'
import { SideItem } from '@/shell/SideItem'

export const ADMIN_ICONS: Record<string, Icon> = { dashboard: GaugeIcon, users: UsersIcon, accounts: AtIcon, verification: SealCheckIcon, templates: LayoutIcon, data: DatabaseIcon, activity: ClockCounterClockwiseIcon, customize: PaintBrushIcon, settings: GearSixIcon }
export const useOverview = () => useQuery({ queryKey: ['admin', 'overview'], queryFn: () => api.get<AdminOverview>('/admin/overview'), staleTime: 20_000 })
export const adminPath = (key: string) => (key === 'dashboard' ? '/admin' : `/admin/${key}`)

export default function AdminNav() {
  const items = useSite((s) => s.nav.admin)
  const totals = useOverview().data?.totals
  const now = useLocation().pathname.split('/')[2] || 'dashboard'
  const waiting: Record<string, number | undefined> = { users: totals?.pendingUsers, verification: totals?.pendingVerifications }
  return items.filter((i) => !i.hidden && ADMIN_ICONS[i.key]).map((i) => {
    const Mark = ADMIN_ICONS[i.key]!
    return <SideItem key={i.key} to={adminPath(i.key)} group="admin" on={now === i.key} label={i.label} icon={<Mark size={20} weight={now === i.key ? 'fill' : 'regular'} />} count={waiting[i.key]} />
  })
}
