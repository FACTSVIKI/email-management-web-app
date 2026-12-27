import { useEffect, useState } from 'react'
import { MotionConfig } from 'motion/react'
import { ArrowLeftIcon } from '@phosphor-icons/react'
import type { Reach, SetupStart } from '@shared/types'
import { api, ApiError } from '@/lib/api'
import { ReachResult } from '@/parts/Reach'
import { AuthCard } from '@/pages/auth/AuthCard'
import { Envelope } from '@/shell/Envelope'
import { Button, FormProblem, Hosts, NewPassword, Notice, PasswordField, Spinner, TextField, useForm } from '@/ui'

interface Login { database: string; user: string; password: string }
interface Found { hasAdmin: boolean; needsKey: boolean }
type Step = { at: 'database' } | { at: 'admin' } | { at: 'existing'; needsKey: boolean } | { at: 'ready'; signedIn: boolean }

/** The first visit to a new site on shared hosting: which database, and who runs the site. */
export default function Setup({ start }: { start: SetupStart }) {
  const [step, setStep] = useState<Step>({ at: 'database' })
  const [login, setLogin] = useState<Login>({ database: start.database, user: start.user, password: '' })
  const [problem, setProblem] = useState('')
  const [reach, setReach] = useState<Reach | null>(null)
  useEffect(() => {
    document.title = 'Set up your site'
    void toHttps()
    void api.get<Reach>('/setup/reach').then(setReach, () => {})
  }, [])

  const finish = async (admin?: { name: string; email: string; password: string }) => {
    try {
      await api.post('/setup', { ...login, admin, address: location.origin })
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      // Someone has finished in another tab, so the site itself is behind this address now.
      if (error.status === 401 || error.status === 404) return location.assign('/')
      if (!error.fields.database && !error.fields.user) throw error
      setProblem(Object.values(error.fields).join(' '))
      return setStep({ at: 'database' })
    }
    const signedIn = admin ? await api.post('/auth/login', { email: admin.email, password: admin.password, remember: true }).then(() => true, () => false) : false
    setStep({ at: 'ready', signedIn })
  }
  return (
    <MotionConfig reducedMotion="user">
      <Envelope />
      {step.at === 'database' ? (
        <Database
          key="database" start={start} login={login} problem={problem}
          done={(values, { hasAdmin, needsKey }) => {
            setLogin(values)
            setProblem('')
            setStep(hasAdmin ? { at: 'existing', needsKey } : { at: 'admin' })
          }}
        />
      ) : step.at === 'admin' ? (
        <Administrator key="admin" finish={finish} back={() => setStep({ at: 'database' })} />
      ) : step.at === 'existing' ? (
        <Existing key="existing" needsKey={step.needsKey} finish={finish} back={() => setStep({ at: 'database' })} />
      ) : (
        <Ready key="ready" reach={reach} signedIn={step.signedIn} />
      )}
      <Hosts />
    </MotionConfig>
  )
}

/** A new address often has its certificate already, but people arrive without it. */
async function toHttps() {
  if (location.protocol !== 'http:') return
  const there = await fetch(`https://${location.host}/api/setup/here`).then((r) => r.json() as Promise<{ here?: boolean }>).catch(() => null)
  if (there?.here) location.replace(`https:${location.href.slice(5)}`)
}

function Database({ start, login, problem, done }: { start: SetupStart; login: Login; problem: string; done: (login: Login, found: Found) => void }) {
  const form = useForm<Record<keyof Login, string>>({ ...login })
  const trimmed = (v: Login) => ({ database: v.database.trim(), user: v.user.trim(), password: v.password.trim() })
  return (
    <AuthCard
      wide title={start.known ? 'Who runs this site?' : 'Set up your site'}
      intro={start.known ? 'The database has no administrator yet. To show that the site is yours, enter the password of its database user.' : 'Two short steps. First the database, which holds everything except files.'}
    >
      {location.protocol === 'http:' && location.hostname !== 'localhost' && (
        <Notice tone="warn">This page is open without https, so others could read the passwords you type. cPanel gets a certificate for a new address by itself, but that can take a while. If you see Run AutoSSL under SSL/TLS Status, press it. Then open this page with https:// in front.</Notice>
      )}
      <form className="form" ref={form.ref} onSubmit={form.submit(async (v) => done(trimmed(v), await api.post<Found>('/setup/database', trimmed(v))))}>
        <FormProblem>{form.problem || problem}</FormProblem>
        {!start.known && (
          <ol className="steps">
            <li>In cPanel, open <strong>Database Wizard</strong>. Older versions call it <strong>MySQL Database Wizard</strong>.</li>
            <li>Create a database, then a user with a password.</li>
            <li>Tick <strong>ALL PRIVILEGES</strong> and go on to the end. Then enter the same three things here.</li>
          </ol>
        )}
        <div className="form-2">
          <TextField label="Database" autoFocus={!start.known} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={`${start.prefix}mail`} disabled={start.known} {...form.field('database')} />
          <TextField label="Database user" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={`${start.prefix}mail`} disabled={start.known} {...form.field('user')} />
        </div>
        <PasswordField label="Password of the database user" autoFocus={start.known} autoComplete="off" {...form.field('password')} />
        <Button type="submit" kind="main" size="l" wide busy={form.busy}>Continue</Button>
      </form>
    </AuthCard>
  )
}

const Back = ({ go }: { go: () => void }) => <Button size="s" kind="quiet" icon={<ArrowLeftIcon size={16} />} onClick={go} style={{ alignSelf: 'flex-start', margin: '-8px 0 -10px -10px' }}>Back</Button>

function Administrator({ finish, back }: { finish: (admin: { name: string; email: string; password: string }) => Promise<void>; back: () => void }) {
  const form = useForm({ name: '', email: '', password: '' })
  return (
    <AuthCard wide title="Now you" intro="With this you sign in as the administrator. You can change it later.">
      <Back go={back} />
      <form className="form" ref={form.ref} onSubmit={form.submit(finish)}>
        <FormProblem>{form.problem}</FormProblem>
        <TextField label="Your name" autoFocus autoComplete="name" {...form.field('name')} />
        <TextField label="Your email address" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" {...form.field('email')} />
        <NewPassword label="A new password for this site" {...form.field('password')} />
        <Button type="submit" kind="main" size="l" wide busy={form.busy}>{form.busy ? 'Setting up' : 'Finish'}</Button>
      </form>
    </AuthCard>
  )
}

function Existing({ needsKey, finish, back }: { needsKey: boolean; finish: () => Promise<void>; back: () => void }) {
  const form = useForm({})
  return (
    <AuthCard wide title="This database is in use" intro="It holds a site with an administrator already. You can go on with that one: its people, mailboxes and settings stay as they are.">
      <Back go={back} />
      <form className="form" ref={form.ref} onSubmit={form.submit(() => finish())}>
        <FormProblem>{form.problem}</FormProblem>
        {needsKey && <Notice tone="warn">The saved passwords in it are locked with the file <strong>secret.key</strong> from the data folder of the earlier installation. Copy that file into <strong>nightpost/data</strong> first. Without it, the password of every mailbox has to be entered again.</Notice>}
        <Button type="submit" kind="main" size="l" wide busy={form.busy}>Go on with this site</Button>
      </form>
    </AuthCard>
  )
}

function Ready({ reach, signedIn }: { reach: Reach | null; signedIn: boolean }) {
  return (
    <AuthCard wide title="Your site is ready" intro={signedIn ? 'You are signed in. Next, connect your first mailbox.' : 'Sign in with your email address and password.'}>
      {reach ? <ReachResult reach={reach} /> : <p className="row dim"><Spinner />Checking whether Gmail, Yahoo and Yandex can be reached from this server</p>}
      <Button kind="main" size="l" wide onClick={() => location.assign('/')}>{signedIn ? 'Open the app' : 'Go to sign in'}</Button>
    </AuthCard>
  )
}
