import { lazy, Suspense } from 'react'
import { Link, useLocation } from 'react-router'
import { ArrowLeftIcon, FilesIcon, GearSixIcon, KeyboardIcon, LayoutIcon, PencilSimpleIcon, SealCheckIcon, ShieldCheckIcon, SignOutIcon, TrayIcon, type Icon } from '@phosphor-icons/react'
import { write } from '@/lib/compose'
import { usePhone } from '@/lib/hooks'
import { unreadIn, useSummary } from '@/lib/mail'
import { signOut, useMe } from '@/lib/session'
import { useSite } from '@/lib/site'
import { Avatar, Bones, Button, openMenu } from '@/ui'
import { FilesNav } from '@/pages/files/FilesNav'
import { SettingsNav } from '@/pages/settings/SettingsNav'
import { TemplatesNav } from '@/pages/templates/TemplatesNav'
import { Brand } from './Brand'
import { MailNav } from './MailNav'
import { Bell } from './Notifications'
import { closeDrawer } from './Panel'
import { showShortcuts } from './Shortcuts'
import { SideItem } from './SideItem'

const AdminNav = lazy(() => import('@/pages/admin/AdminNav'))
export const NAV_ICONS: Record<string, Icon> = { mail: TrayIcon, files: FilesIcon, templates: LayoutIcon, verification: SealCheckIcon, settings: GearSixIcon }

export const useSection = () => useLocation().pathname.split('/')[1] || 'mail'

export function Sidebar() {
  const me = useMe()
  const section = useSection()
  const admin = section === 'admin'
  return (
    <nav className="side glass" aria-label="Main">
      <div className="side-top">
        <Link to="/mail" className="brand" onClick={closeDrawer}><Brand /></Link>
        {!admin && <Button kind="main" wide icon={<PencilSimpleIcon size={18} weight="bold" />} onClick={() => { closeDrawer(); write() }}>Write</Button>}
      </div>
      {admin ? (
        <Suspense fallback={<div style={{ padding: 20 }}><Bones /></div>}>
          <div className="side-more" style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }}>
            <SideItem to="/mail" group="admin" on={false} icon={<ArrowLeftIcon size={19} />} label="Back to mail" />
            <AdminNav />
          </div>
        </Suspense>
      ) : (
        <>
          <Sections section={section} />
          <div className="side-more">
            {section === 'files' ? <FilesNav /> : section === 'templates' ? <TemplatesNav /> : section === 'settings' ? <SettingsNav /> : <MailNav />}
          </div>
        </>
      )}
      <div className="side-foot">
        <UserButton name={me.name} avatar={me.avatar} />
        <Bell />
      </div>
    </nav>
  )
}

function Sections({ section }: { section: string }) {
  const me = useMe()
  const items = useSite((s) => s.nav.user)
  const { data } = useSummary()
  return (
    <div className="side-nav">
      {items.filter((i) => !i.hidden && NAV_ICONS[i.key]).map((i) => {
        const Mark = NAV_ICONS[i.key]!
        const on = section === i.key
        return <SideItem key={i.key} to={`/${i.key}`} group="main" on={on} label={i.label} icon={<Mark size={20} weight={on ? 'fill' : 'regular'} />} count={i.key === 'mail' && !on ? unreadIn(data, 'inbox') : undefined} />
      })}
      {me.role === 'admin' && <SideItem to="/admin" group="main" on={false} label="Admin panel" icon={<ShieldCheckIcon size={20} />} />}
    </div>
  )
}

function UserButton({ name, avatar }: { name: string; avatar: string | null }) {
  const me = useMe()
  const phone = usePhone()
  return (
    <button
      type="button" className="side-me" aria-haspopup="menu"
      onClick={(e) =>
        openMenu(e.currentTarget, [
          { title: me.email },
          { label: 'Settings', icon: <GearSixIcon size={18} />, to: '/settings/profile', onSelect: closeDrawer },
          me.role === 'admin' && { label: 'Admin panel', icon: <ShieldCheckIcon size={18} />, to: '/admin', onSelect: closeDrawer },
          !phone && { label: 'Keyboard shortcuts', icon: <KeyboardIcon size={18} />, hint: '?', onSelect: showShortcuts },
          'line',
          { label: 'Sign out', icon: <SignOutIcon size={18} />, onSelect: () => void signOut() },
        ], { label: 'Your account' })
      }
    >
      <Avatar name={name} src={avatar} size={32} />
      <span className="cut" style={{ fontWeight: 560 }}>{name}</span>
    </button>
  )
}
