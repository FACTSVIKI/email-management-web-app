import { useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeftIcon, GoogleLogoIcon, InfoIcon } from '@phosphor-icons/react'
import type { Account, Provider, Security, ServerSettings } from '@shared/types'
import { api, ApiError } from '@/lib/api'
import { reloadMail } from '@/lib/mail'
import { reloadFiles } from '@/lib/storage'
import { useSite } from '@/lib/site'
import { Button, FormProblem, Notice, PasswordField, SelectField, SwitchRow, TextField, useForm } from '@/ui'

interface Discovery { provider: Provider; label: string; imap: ServerSettings | null; smtp: ServerSettings | null; username: string; note: string | null; supported: boolean }

const Out = ({ to, children }: { to: string; children: ReactNode }) => <a className="link" href={to} target="_blank" rel="noreferrer">{children}</a>

/** How to get a password that other apps may use, per service. They all refuse the normal one. */
export const PASSWORD_STEPS: Record<Exclude<Provider, 'custom'>, ReactNode[]> = {
  gmail: [
    <>Turn on <Out to="https://myaccount.google.com/signinoptions/twosv">2-Step Verification</Out> for this Google account, if it isn’t on yet.</>,
    <>Open <Out to="https://myaccount.google.com/apppasswords">App passwords</Out>, type any name and press Create.</>,
    <>Copy the 16 letters Google shows and paste them here.</>,
  ],
  yahoo: [
    <>Open <Out to="https://login.yahoo.com/account/security">Account security</Out> at Yahoo and choose to generate an app password.</>,
    <>Type any name and press Generate password.</>,
    <>Copy the password Yahoo shows and paste it here.</>,
  ],
  yandex: [
    <>In Yandex Mail, open <Out to="https://mail.yandex.com/#setup/client">Email clients</Out>, tick “From the imap.yandex.com server via IMAP” and save.</>,
    <>Open <Out to="https://id.yandex.com/security/app-passwords">App passwords</Out> and create one for Mail.</>,
    <>Copy it and paste it here.</>,
  ],
}

export function PasswordSteps({ provider }: { provider: Provider }) {
  if (provider === 'custom') return null
  return <ol className="steps">{PASSWORD_STEPS[provider].map((step, i) => <li key={i}>{step}</li>)}</ol>
}

const PORTS: Record<'imap' | 'smtp', Record<Security, number>> = { imap: { tls: 993, starttls: 143, none: 143 }, smtp: { tls: 465, starttls: 587, none: 25 } }

export function ServerFields({ kind, value, onChange, errorOf }: { kind: 'imap' | 'smtp'; value: ServerSettings; onChange: (value: ServerSettings) => void; errorOf: (name: string) => string | undefined }) {
  return (
    <div className="server-fields">
      <TextField label={kind === 'imap' ? 'Incoming server (IMAP)' : 'Outgoing server (SMTP)'} placeholder={kind === 'imap' ? 'imap.example.com' : 'smtp.example.com'} spellCheck={false} autoCapitalize="none" value={value.host} onChange={(host) => onChange({ ...value, host })} error={errorOf(`${kind}.host`)} />
      <TextField label="Port" inputMode="numeric" value={value.port ? String(value.port) : ''} onChange={(port) => onChange({ ...value, port: Number(port.replace(/\D/g, '')) })} error={errorOf(`${kind}.port`)} />
      <SelectField
        label="Security" value={value.security} error={errorOf(`${kind}.security`)}
        onChange={(security) => onChange({ ...value, security: security as Security, port: Object.values(PORTS[kind]).includes(value.port) || !value.port ? PORTS[kind][security as Security] : value.port })}
        options={[{ value: 'tls', label: 'SSL/TLS' }, { value: 'starttls', label: 'STARTTLS' }, { value: 'none', label: 'None' }]}
      />
    </div>
  )
}

/** What each server said, when they said different things. */
export function connectionProblem(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null
  const { imap, smtp } = error.extra as { imap?: string | null; smtp?: string | null }
  return imap && smtp && imap !== smtp ? `Incoming mail: ${imap} Outgoing mail: ${smtp}` : null
}

interface Props {
  start?: string
  /** Where to send it. Administrators add mailboxes for other people through another address. */
  endpoint?: string
  admin?: boolean
  done: (account: Account) => void
}

/** One address is enough to begin with. The app works out the service and asks only for what is missing. */
export function ConnectMailbox({ start = '', endpoint = '/accounts', admin, done }: Props) {
  const googleReady = useSite((s) => s.googleConnected) && !admin
  const allowed = useSite((s) => s.providers)
  const [found, setFound] = useState<Discovery | null>(null)
  const [servers, setServers] = useState(false)
  const [byPassword, setByPassword] = useState(false)
  const form = useForm({
    email: start, password: '', displayName: '', username: '', skipCheck: false,
    imap: { host: '', port: 993, security: 'tls' } as ServerSettings, smtp: { host: '', port: 465, security: 'tls' } as ServerSettings,
  })
  const { values, set } = form

  const look = form.submit(async ({ email }) => {
    const result = await api.post<Discovery>('/accounts/discover', { email })
    form.setValues((v) => ({ ...v, email: email.trim().toLowerCase(), username: result.username === email.trim().toLowerCase() ? '' : result.username, ...(result.imap ? { imap: result.imap } : {}), ...(result.smtp ? { smtp: result.smtp } : {}) }))
    setServers(result.provider === 'custom' && !(result.imap && result.smtp))
    setByPassword(false)
    setFound(result)
  })
  const connect = form.submit(async (v) => {
    try {
      const custom = found!.provider === 'custom'
      const account = await api.post<Account>(endpoint, {
        provider: found!.provider, email: v.email, password: v.password, displayName: v.displayName, username: v.username || undefined,
        ...(custom ? { imap: v.imap, smtp: v.smtp } : {}), ...(admin ? { skipCheck: v.skipCheck } : {}),
      })
      void reloadMail()
      void reloadFiles()
      done(account)
    } catch (error) {
      const both = connectionProblem(error)
      if (both) throw new Error(both)
      throw error
    }
  })
  const back = () => { setFound(null); form.setProblem(''); set('password', '') }
  const off = found && !admin && !allowed[found.provider]
  const kinds = [allowed.gmail && 'Gmail', allowed.yahoo && 'Yahoo', allowed.yandex && 'Yandex', allowed.custom && 'addresses on your own domain'].filter(Boolean) as string[]

  return (
    <AnimatePresence mode="wait" initial={false}>
      {!found ? (
        <motion.form key="address" ref={form.ref} className="form" onSubmit={look} initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.16 }}>
          <FormProblem>{form.problem}</FormProblem>
          <TextField label="Email address" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" placeholder="name@example.com" data-autofocus autoFocus {...form.field('email')} hint={`Works with ${kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}` : kinds[0]}.`} />
          <Button type="submit" kind="main" busy={form.busy} style={{ alignSelf: 'flex-start' }}>Continue</Button>
        </motion.form>
      ) : (
        <motion.form key="details" ref={form.ref} className="form" onSubmit={connect} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }} transition={{ duration: 0.16 }}>
          <div className="row">
            <Button size="s" kind="quiet" icon={<ArrowLeftIcon size={16} />} onClick={back} style={{ marginLeft: -10 }}>Back</Button>
            <span className="cut"><strong>{values.email}</strong> <span className="faint">{found.label !== values.email.split('@')[1] && found.label}</span></span>
          </div>
          {off || !found.supported ? (
            <Notice tone="warn">{off ? 'Your administrator has turned off this kind of mailbox.' : found.note}</Notice>
          ) : (
            <>
              <FormProblem>{form.problem}</FormProblem>
              {found.note && <Notice icon={<InfoIcon size={20} />}>{found.note}</Notice>}
              {found.provider === 'gmail' && googleReady && !byPassword ? (
                <>
                  <p className="dim">Google asks you to confirm, then your mail and Drive appear here. No password is stored.</p>
                  <a className="btn" data-kind="main" href={`/api/auth/google/start?mode=connect&hint=${encodeURIComponent(values.email)}`} style={{ alignSelf: 'flex-start' }}><GoogleLogoIcon size={19} weight="bold" />Continue with Google</a>
                  <button type="button" className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setByPassword(true)}>Use an app password instead</button>
                </>
              ) : (
                <>
                  {found.provider !== 'custom' && <><p className="dim">{found.label} needs an app password: a separate password made for one app. {admin ? 'The' : 'Your'} normal one won’t work.</p><PasswordSteps provider={found.provider} /></>}
                  <PasswordField label={found.provider === 'custom' ? 'Mailbox password' : 'App password'} autoComplete="off" data-autofocus autoFocus {...form.field('password')} />
                  <TextField label="Name people see" placeholder={admin ? '' : 'Alex Rivera'} {...form.field('displayName')} hint={admin ? 'Shown beside the address on mail they send.' : 'Shown beside your address on mail you send. You can change it later.'} />
                  {found.provider === 'custom' && (
                    servers ? (
                      <>
                        <TextField label={<>Username <span className="faint">(if it isn’t the address)</span></>} autoCapitalize="none" spellCheck={false} {...form.field('username')} />
                        <ServerFields kind="imap" value={values.imap} onChange={(v) => set('imap', v)} errorOf={form.errorOf} />
                        <ServerFields kind="smtp" value={values.smtp} onChange={(v) => set('smtp', v)} errorOf={form.errorOf} />
                      </>
                    ) : (
                      <p className="faint small">Servers found: {values.imap.host} and {values.smtp.host}. <button type="button" className="link" onClick={() => setServers(true)}>Change</button></p>
                    )
                  )}
                  {admin && <SwitchRow title="Save without signing in first" checked={values.skipCheck} onChange={(on) => set('skipCheck', on)}>The mailbox is stored as entered, even if the password is wrong or the server is down.</SwitchRow>}
                  <Button type="submit" kind="main" busy={form.busy} style={{ alignSelf: 'flex-start' }}>{form.busy ? 'Signing in to the mailbox…' : 'Connect mailbox'}</Button>
                </>
              )}
            </>
          )}
        </motion.form>
      )}
    </AnimatePresence>
  )
}
