import { lazy, Suspense } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { Chips, Loading } from '@/ui'
import { useTitle } from '@/lib/site'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'
import { SETTINGS } from './SettingsNav'

const PAGES = { profile: lazy(() => import('./Profile')), mailboxes: lazy(() => import('./Mailboxes')), security: lazy(() => import('./Security')), reading: lazy(() => import('./Reading')) }

export default function Settings() {
  const { section = 'profile' } = useParams()
  const page = SETTINGS.find((s) => s.key === section)
  useTitle(page?.label)
  useScene()
  if (!page) return <Navigate to="/settings/profile" replace />
  const Page = PAGES[page.key as keyof typeof PAGES]
  return (
    <Panel>
      <PanelHead title={page.label} />
      <Chips phone label="Settings" current={section}>
        {SETTINGS.map((s) => <Link key={s.key} to={`/settings/${s.key}`} className="chip" aria-current={s.key === section ? 'page' : undefined}>{s.label}</Link>)}
      </Chips>
      <div className="scroll">
        <div className="panel-body page"><Suspense fallback={<Loading />}><Page key={section} /></Suspense></div>
      </div>
    </Panel>
  )
}
