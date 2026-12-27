import { lazy, Suspense, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Link, Outlet } from 'react-router'
import { ListIcon, PencilSimpleIcon } from '@phosphor-icons/react'
import { api } from '@/lib/api'
import { useBack } from '@/lib/back'
import { useCompose, write } from '@/lib/compose'
import { useKeys, usePhone } from '@/lib/hooks'
import { useLive } from '@/lib/live'
import { useMe } from '@/lib/session'
import { loadSite, site, useSite } from '@/lib/site'
import { UploadTray } from '@/parts/UploadTray'
import { FreeToLeave } from '@/ui'
import { closeFlap } from './Envelope'
import { closeDrawer, openDrawer, useDrawer } from './Panel'
import { Shortcuts, showShortcuts } from './Shortcuts'
import { SignedOut } from './SignedOut'
import { NAV_ICONS, Sidebar, useSection } from './Sidebar'

const Compose = lazy(() => import('@/pages/mail/Compose'))

export default function AppShell() {
  const phone = usePhone()
  const composing = useCompose((s) => s.seed !== null || s.waiting)
  // Once used, the window stays in place, so that it can also leave gracefully.
  const [writer, setWriter] = useState(composing)
  if (composing && !writer) setWriter(true)
  useLive()
  const { role } = useMe()
  useEffect(() => {
    // The site was set up before it had its certificate. From now on its links lead to https.
    if (role === 'admin' && location.protocol === 'https:' && site().address === `http://${location.host}`) void api.put('/admin/settings/address', { url: location.origin }).then(loadSite, () => {})
  }, [role])
  useKeys({
    c: (e) => { e.preventDefault(); write() },
    '?': showShortcuts,
    '/': (e) => {
      const search = document.querySelector<HTMLInputElement>('[data-search]')
      if (!search) return
      e.preventDefault()
      search.focus()
      search.select()
    },
  })
  useEffect(() => {
    closeFlap()
    // Fetched quietly in advance, so that writing starts without a wait.
    const timer = setTimeout(() => void import('@/pages/mail/Compose'), 1800)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div className="app">
      {!phone && <Sidebar />}
      <main className="panes"><Outlet /></main>
      {phone && <TabBar />}
      {phone && <Drawer />}
      <Suspense>{writer && <Compose />}</Suspense>
      <UploadTray />
      <Shortcuts />
      <SignedOut />
    </div>
  )
}

function TabBar() {
  const section = useSection()
  const items = useSite((s) => s.nav.user).filter((i) => !i.hidden && i.key !== 'settings' && i.key !== 'verification' && NAV_ICONS[i.key])
  const tab = (i: (typeof items)[number]) => {
    const Mark = NAV_ICONS[i.key]!
    return <Link key={i.key} to={`/${i.key}`} aria-current={section === i.key ? 'page' : undefined}><Mark size={23} weight={section === i.key ? 'fill' : 'regular'} /><span>{i.label}</span></Link>
  }
  return (
    <nav className="tabs glass" aria-label="Sections">
      {items.slice(0, 2).map(tab)}
      <button type="button" className="write" aria-label="Write" onClick={() => write()}><PencilSimpleIcon size={23} weight="bold" /></button>
      {items.slice(2, 3).map(tab)}
      <button type="button" onClick={openDrawer}><ListIcon size={23} /><span>Menu</span></button>
    </nav>
  )
}

function Drawer() {
  const open = useDrawer((s) => s.open)
  useBack(closeDrawer, open)
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && closeDrawer()
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [open])
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="drawer" initial={{ backgroundColor: 'rgba(0,0,0,0)' }} animate={{ backgroundColor: 'rgba(0,0,0,0.5)' }} exit={{ backgroundColor: 'rgba(0,0,0,0)' }} transition={{ duration: 0.22 }} onClick={(e) => e.target === e.currentTarget && closeDrawer()}>
          <motion.div style={{ height: '100%', width: 'fit-content' }} initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}>
            <FreeToLeave><Sidebar /></FreeToLeave>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
