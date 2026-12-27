import { lazy, Suspense, type ReactNode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { MotionConfig } from 'motion/react'
import { createBrowserRouter, Navigate, Outlet, useLocation, useRouteError, useSearchParams, type RouteObject } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import './lib/back' // Before the router below: see there.
import { nav } from './lib/nav'
import { queries } from './lib/query'
import { leaving, useSession } from './lib/session'
import { Button, Empty, Hosts, Problem, Spinner } from './ui'
import { StoragePicker } from './parts/PlacePicker'
import { Viewer } from './parts/Viewer'
import AppShell from './shell/AppShell'
import { Envelope } from './shell/Envelope'
import Mail from './pages/mail/Mail'
import SignIn from './pages/auth/SignIn'
import { TemplatePreview } from './pages/templates/TemplatePreview'

const Gate = lazy(() => import('./pages/auth/Gate'))
const page = (load: () => Promise<{ default: React.ComponentType }>): Pick<RouteObject, 'lazy'> => ({ lazy: async () => ({ Component: (await load()).default }) })

const Splash = () => <div className="splash" role="status" aria-label="Loading"><Spinner size={28} /></div>
/** For a message that is all there is on the screen. */
const Alone = ({ children }: { children: ReactNode }) => <div className="splash"><div className="glass" style={{ width: 'min(92vw, 460px)' }}>{children}</div></div>

function Root() {
  return (
    <>
      <Envelope />
      <Outlet />
      <Viewer />
      <StoragePicker />
      <TemplatePreview />
      <Hosts />
    </>
  )
}

/** Screens for people who are signed in. Everyone else is asked to sign in first and then brought back. */
function Members() {
  const { data: me, isPending, error, refetch } = useSession()
  const place = useLocation()
  if (isPending) return <Splash />
  if (me === undefined) return <Alone><Problem error={error} retry={() => void refetch()} title="The app could not start" /></Alone>
  if (!me) {
    const next = leaving.current ? '/' : place.pathname + place.search
    return <Navigate to={next === '/' || next === '/mail' ? '/sign-in' : `/sign-in?next=${encodeURIComponent(next)}`} replace />
  }
  if (me.gate) return <Suspense fallback={<Splash />}><Gate me={me} /></Suspense>
  return <AppShell />
}

function Admins() {
  return useSession().data?.role === 'admin' ? <Outlet /> : <Navigate to="/mail" replace />
}

/** Sign-in screens step aside for someone who is already in. */
function Guests() {
  const { data: me, isPending } = useSession()
  const [params] = useSearchParams()
  if (isPending) return <Splash />
  const next = params.get('next')
  if (me) return <Navigate to={next?.startsWith('/') && !next.startsWith('//') ? next : '/mail'} replace />
  return <Outlet />
}

function Crash() {
  const error = useRouteError()
  console.error(error)
  return (
    <>
      <Envelope />
      <Alone>
        <Empty title="This screen stopped working" action={<div className="row"><Button kind="main" onClick={() => location.reload()}>Reload</Button><Button onClick={() => location.assign('/mail')}>Go to mail</Button></div>}>
          Reloading usually fixes it. Nothing you saved is lost.
        </Empty>
      </Alone>
    </>
  )
}

const router = createBrowserRouter([
  {
    Component: Root,
    ErrorBoundary: Crash,
    HydrateFallback: Splash,
    children: [
      { path: 'verified/:code', ...page(() => import('./pages/auth/Verified')) },
      { path: 'reset/:token', lazy: async () => ({ Component: (await import('./pages/auth/Forgot')).Reset }) },
      {
        Component: Guests,
        children: [
          { path: 'sign-in', Component: SignIn },
          { path: 'register', ...page(() => import('./pages/auth/Register')) },
          { path: 'forgot', ...page(() => import('./pages/auth/Forgot')) },
        ],
      },
      {
        Component: Members,
        children: [
          { index: true, element: <Navigate to="/mail" replace /> },
          { path: 'mail/:place?/:message?', Component: Mail },
          { path: 'files/:space?/:folder?', ...page(() => import('./pages/files/Files')) },
          { path: 'edit/:file', ...page(() => import('./pages/edit/Edit')) },
          { path: 'templates', ...page(() => import('./pages/templates/Templates')) },
          { path: 'templates/:id', ...page(() => import('./pages/templates/TemplateEditor')) },
          { path: 'verification', ...page(() => import('./pages/verification/Verification')) },
          { path: 'settings/:section?', ...page(() => import('./pages/settings/Settings')) },
          {
            path: 'admin', Component: Admins,
            children: [
              { index: true, ...page(() => import('./pages/admin/Dashboard')) },
              { path: 'users', ...page(() => import('./pages/admin/Users')) },
              { path: 'users/:id/templates/:template', ...page(() => import('./pages/admin/PersonTemplate')) },
              { path: 'users/:id/:tab?', ...page(() => import('./pages/admin/User')) },
              { path: 'accounts', ...page(() => import('./pages/admin/Accounts')) },
              { path: 'verification', ...page(() => import('./pages/admin/Verifications')) },
              { path: 'templates', ...page(() => import('./pages/admin/Library')) },
              { path: 'templates/:id', lazy: async () => ({ Component: (await import('./pages/admin/Library')).LibraryEditor }) },
              { path: 'data/:table?', ...page(() => import('./pages/admin/Data')) },
              { path: 'activity', ...page(() => import('./pages/admin/Activity')) },
              { path: 'customize', ...page(() => import('./pages/admin/Customize')) },
              { path: 'settings', ...page(() => import('./pages/admin/Settings')) },
              { path: '*', element: <Navigate to="/admin" replace /> },
            ],
          },
          { path: '*', element: <Navigate to="/mail" replace /> },
        ],
      },
    ],
  },
])
nav.go = (path) => void router.navigate(path)
// Going to the page that is open already, as with a double click, adds nothing to the history. Links do this by themselves.
const { navigate } = router
router.navigate = ((to: string, options?: object) => {
  const { pathname, search, hash } = router.state.location
  return navigate(to, to === pathname + search + hash ? { ...options, replace: true } : options)
}) as typeof navigate

export default function App() {
  return (
    <QueryClientProvider client={queries}>
      <MotionConfig reducedMotion="user">
        <RouterProvider router={router} />
      </MotionConfig>
    </QueryClientProvider>
  )
}
