import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/wix-madefor-text'
import '@fontsource-variable/wix-madefor-display'
import './styles/base.css'
import './styles/ui.css'
import './styles/shell.css'
import './styles/auth.css'
import './styles/mail.css'
import './styles/files.css'
import './styles/pages.css'
import './styles/edit.css'
import './styles/templates.css'
import './styles/admin.css'
import App from './App'
import { site } from './lib/site'

// After an update, pages that are still open ask for files that no longer exist. A reload fixes that, once.
addEventListener('vite:preloadError', (event) => {
  const last = Number(sessionStorage.getItem('reloaded') ?? 0)
  if (Date.now() - last < 20_000) return
  event.preventDefault()
  sessionStorage.setItem('reloaded', String(Date.now()))
  location.reload()
})

// On shared hosting, a new site asks for its database here first.
const setup = document.getElementById('setup')?.textContent
const Setup = lazy(() => import('./pages/setup/Setup'))

// Where https is the address of the site, signing in only works there.
if (location.protocol === 'http:' && site().address === `https://${location.host}`) location.replace(`https:${location.href.slice(5)}`)
else
  createRoot(document.getElementById('app')!).render(
    <StrictMode>{setup ? <Suspense><Setup start={JSON.parse(setup)} /></Suspense> : <App />}</StrictMode>,
  )
