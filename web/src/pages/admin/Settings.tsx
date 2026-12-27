import { useState } from 'react'
import { CheckCircleIcon, CopyIcon, PaperPlaneTiltIcon } from '@phosphor-icons/react'
import { Link } from 'react-router'
import type { SiteSettings } from '@shared/settings'
import type { Reach } from '@shared/types'
import { putSettings, saveSettings, useLabel, useSettings, type AllSettings } from '@/lib/admin'
import { api } from '@/lib/api'
import { copyText } from '@/lib/files'
import { useMe } from '@/lib/session'
import { useTitle } from '@/lib/site'
import { AreaField, askFor, Bones, Button, confirmAction, FormProblem, IconButton, Notice, PasswordField, Problem, SelectField, SwitchRow, Tag, TextField, toast, toastError, useForm } from '@/ui'
import { ReachResult } from '@/parts/Reach'
import { Section } from '@/parts/Section'
import { useUnsaved } from '@/parts/unsaved'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'
import { Choices, NumberField, Words } from './parts'
import { SaveBar } from './SaveBar'

const PARTS = ['registration', 'security', 'providers', 'limits', 'verification'] as const
type Draft = Pick<SiteSettings, (typeof PARTS)[number]>
const pick = (site: SiteSettings): Draft => ({ registration: site.registration, security: site.security, providers: site.providers, limits: site.limits, verification: site.verification })

export default function Settings() {
  const label = useLabel('settings')
  useTitle(label)
  useScene()
  const { data, error, refetch } = useSettings()
  return (
    <Panel>
      <PanelHead title={label} />
      {data ? <Work saved={data} /> : <div className="panel-body page">{error ? <Problem error={error} retry={() => void refetch()} /> : <Bones rows={9} height={32} />}</div>}
    </Panel>
  )
}

function Work({ saved }: { saved: AllSettings }) {
  const form = useForm<Draft>(() => pick(saved.site))
  const { values, set, errorOf } = form
  const changed = PARTS.filter((part) => JSON.stringify(values[part]) !== JSON.stringify(saved.site[part]))
  const dirty = changed.length > 0
  useUnsaved(dirty, 'the settings')
  const save = form.submit(async (v) => {
    const next = await saveSettings(Object.fromEntries(changed.map((part) => [part, v[part]])))
    form.setValues(pick(next.site))
    toast('Settings saved.', { tone: 'good' })
  })
  const { registration, security, providers, limits, verification } = values
  const errors = Object.values(form.errors)
  return (
    <>
      <div className="scroll">
        <div className="panel-body page">
          <Section title="Who can join" intro="You can always create users yourself, whatever is chosen here.">
            <Choices
              label="Who can join" value={registration.mode} onChange={(mode) => set('registration', { ...registration, mode })}
              options={[
                { value: 'open', label: 'Anyone', text: 'People sign up and start right away.' },
                { value: 'approval', label: 'Anyone, after you let them in', text: 'New people wait on the Users page until you say yes.' },
                { value: 'closed', label: 'Only people you add', text: 'The sign-up page is closed. Administrators create every user.' },
              ]}
            />
            <SwitchRow title="Sign up with Google" checked={registration.google && registration.mode !== 'closed'} disabled={registration.mode === 'closed' || !saved.public.googleConnected} onChange={(google) => set('registration', { ...registration, google })}>
              {saved.public.googleConnected ? 'New people can join with their Google account. Those who have joined can always sign in with it.' : 'Connect Google at the end of this page first.'}
            </SwitchRow>
          </Section>

          <Section title="Signing in">
            <div className="form">
              <NumberField label="Shortest password" unit="characters" value={security.minPasswordLength} onChange={(minPasswordLength) => set('security', { ...security, minPasswordLength })} error={errorOf('security.minPasswordLength')} hint="Applies to new passwords." />
              <NumberField label="Stay signed in" unit="days" value={security.sessionDays} onChange={(sessionDays) => set('security', { ...security, sessionDays })} error={errorOf('security.sessionDays')} />
              <SelectField
                label="2-step verification" value={security.requireTwoFactor} onChange={(v) => set('security', { ...security, requireTwoFactor: v as SiteSettings['security']['requireTwoFactor'] })}
                options={[{ value: 'off', label: 'Everyone decides for themselves' }, { value: 'admins', label: 'Required for administrators' }, { value: 'everyone', label: 'Required for everyone' }]}
                hint={security.requireTwoFactor !== 'off' ? 'People without it have to set it up the next time they open the app.' : undefined}
              />
            </div>
          </Section>

          <Section title="Mailboxes people can add" intro="Mailboxes that are already connected keep working when you switch their kind off.">
            {([['gmail', 'Gmail'], ['yahoo', 'Yahoo Mail'], ['yandex', 'Yandex Mail'], ['custom', 'Custom domains and other services']] as const).map(([key, name]) => <SwitchRow key={key} title={name} checked={providers[key]} onChange={(on) => set('providers', { ...providers, [key]: on })} />)}
            {!Object.values(providers).some(Boolean) && <Notice tone="warn">Nobody can add a mailbox while all of these are off.</Notice>}
          </Section>

          <Connections />

          <Section title="Limits">
            <div className="form">
              <NumberField label="Mailboxes per person" value={limits.accountsPerUser} onChange={(accountsPerUser) => set('limits', { ...limits, accountsPerUser })} error={errorOf('limits.accountsPerUser')} />
              <NumberField label="Attachments per message" unit="MB" value={limits.attachmentMb} onChange={(attachmentMb) => set('limits', { ...limits, attachmentMb })} error={errorOf('limits.attachmentMb')} hint="Gmail, Yahoo and most other services accept about 25 MB." />
              <NumberField label="Largest file in Files" unit="MB" value={limits.fileMb} onChange={(fileMb) => set('limits', { ...limits, fileMb })} error={errorOf('limits.fileMb')} hint="For Google Drive. A file kept inside a mailbox also has to fit through that mail service." />
            </div>
          </Section>

          <Section title="Blue tick" intro={<>Requests arrive under <Link className="link" to="/admin/verification">{saved.site.nav.admin.find((i) => i.key === 'verification')?.label}</Link>. You can also give the tick to anyone without a request.</>}>
            <SwitchRow title="People can ask for it" checked={verification.enabled} onChange={(enabled) => set('verification', { ...verification, enabled })} />
            {verification.enabled && (
              <div className="form" style={{ marginTop: 14 }}>
                <AreaField label="What you want to know from them" rows={4} maxLength={2000} value={verification.instructions} onChange={(instructions) => set('verification', { ...verification, instructions })} error={errorOf('verification.instructions')} hint="Shown above the request form." />
                <Words label="Who an address can belong to" values={verification.categories} onChange={(categories) => set('verification', { ...verification, categories })} placeholder="Business" error={errorOf('verification.categories')} />
                <SwitchRow title="A document is required" checked={verification.requireDocument} onChange={(requireDocument) => set('verification', { ...verification, requireDocument })}>Such as an ID or a business registration. Documents are deleted 30 days after your answer.</SwitchRow>
              </div>
            )}
          </Section>

          {saved.private.address.canChange && <Address saved={saved} />}
          <OutgoingMail saved={saved} />
          <Google saved={saved} />
        </div>
      </div>
      <SaveBar show={dirty} busy={form.busy} note="Changes are not saved yet." problem={form.problem || errors[0]} save={() => void save()} discard={() => { form.setValues(pick(saved.site)); form.setProblem('') }} />
    </>
  )
}

const FromServer = ({ what, hosted }: { what: string; hosted: boolean }) => (
  <Notice>{what} is set {hosted ? 'under Environment variables in Setup Node.js App. Change it there and press Restart.' : 'in the .env file on the server. Change it there and restart the app.'}</Notice>
)

function Connections() {
  const [reach, setReach] = useState<Reach | null>(null)
  const [busy, setBusy] = useState(false)
  const check = async () => {
    setBusy(true)
    await api.get<Reach>('/admin/settings/reach').then(setReach, toastError)
    setBusy(false)
  }
  return (
    <Section title="Connections to mail services" intro="Some hosting companies keep apps from connecting to other mail servers. This shows whether yours does.">
      <div className="form">
        {reach && <ReachResult reach={reach} />}
        <Button busy={busy} style={{ alignSelf: 'flex-start' }} onClick={() => void check()}>{busy ? 'Checking' : reach ? 'Check again' : 'Check now'}</Button>
      </div>
    </Section>
  )
}

/** Only an address that is open right now can be chosen, so nobody gets locked out by a typing mistake. */
function Address({ saved }: { saved: AllSettings }) {
  const { url } = saved.private.address
  const [busy, setBusy] = useState(false)
  const change = async () => {
    setBusy(true)
    await api.put<AllSettings>('/admin/settings/address', { url: location.origin }).then((next) => { putSettings(next); toast('The address is changed.', { tone: 'good' }) }, toastError)
    setBusy(false)
  }
  return (
    <Section title="Address of this site" intro="Links in messages of the app lead here, and so does signing in with Google. To change it, open the app at the new address and come back to this page.">
      <div className="form">
        <span className="once"><code className="grow">{url}</code></span>
        {location.origin !== url && <Button busy={busy} style={{ alignSelf: 'flex-start' }} onClick={() => void change()}>Change to {location.origin}</Button>}
      </div>
    </Section>
  )
}

/** The mailbox of the site itself, for password resets, invitations and notices. */
function OutgoingMail({ saved }: { saved: AllSettings }) {
  const me = useMe()
  const { smtp } = saved.private
  const start = { host: smtp.host, port: String(smtp.port || 465), security: smtp.security as string, user: smtp.user, password: '', from: smtp.from }
  const form = useForm(start)
  const { values, set } = form
  const changed = values.password !== '' || values.host !== start.host || values.port !== start.port || values.security !== start.security || values.user !== start.user || values.from !== start.from
  const test = () => void askFor({ title: 'Send a test message', action: 'Send', input: { label: 'To', value: me.email }, run: (to) => api.post('/admin/settings/smtp/test', { to }) }).then((to) => { if (to) toast(`Sent to ${to}. Look in the spam folder too.`, { tone: 'good' }) })
  const remove = async () => {
    const sure = await confirmAction({ title: 'Remove outgoing mail?', body: 'Password resets by email, invitations and notices stop until you set it up again.', action: 'Remove', danger: true, run: async () => { putSettings(await api.put<AllSettings>('/admin/settings/smtp', { host: '', port: 465, security: 'tls', user: '', from: '' })) } })
    if (sure) form.setValues({ host: '', port: '465', security: 'tls', user: '', password: '', from: '' })
  }
  return (
    <Section title="Outgoing mail of this site" intro="Used for password resets, invitations and notices. People’s own messages always go through their own mailbox.">
      {smtp.fromEnv ? (
        <div className="form"><FromServer what="Outgoing mail" hosted={saved.private.hosted} /><Button icon={<PaperPlaneTiltIcon size={18} />} style={{ alignSelf: 'flex-start' }} onClick={test}>Send a test message</Button></div>
      ) : (
        <form
          className="form" ref={form.ref}
          onSubmit={form.submit(async (v) => {
            const next = putSettings(await api.put<AllSettings>('/admin/settings/smtp', { ...v, port: Number(v.port), password: v.password || undefined }))
            const { smtp: now } = next.private
            form.setValues({ host: now.host, port: String(now.port), security: now.security, user: now.user, password: '', from: now.from })
            toast('Outgoing mail is saved. Send yourself a test message.', { tone: 'good' })
          })}
        >
          <FormProblem>{form.problem}</FormProblem>
          {!saved.public.passwordResetByEmail && <Notice tone="warn">{smtp.host ? 'The saved password can’t be read any more, because this site uses another key now. Enter it again. ' : ''}Without this, nobody can reset a password by email. You can still give people a new one yourself.</Notice>}
          <div className="server-fields">
            <TextField label="Server" placeholder="smtp.example.com" spellCheck={false} autoCapitalize="none" {...form.field('host')} />
            <TextField label="Port" inputMode="numeric" {...form.field('port')} onChange={(port) => set('port', port.replace(/\D/g, ''))} />
            <SelectField label="Security" {...form.field('security')} options={[{ value: 'tls', label: 'SSL/TLS' }, { value: 'starttls', label: 'STARTTLS' }, { value: 'none', label: 'None' }]} onChange={(security) => { set('security', security); if (['465', '587', '25', ''].includes(values.port)) set('port', security === 'tls' ? '465' : security === 'starttls' ? '587' : '25') }} />
          </div>
          <div className="form-2">
            <TextField label="User name" autoComplete="off" spellCheck={false} autoCapitalize="none" {...form.field('user')} />
            <PasswordField label="Password" autoComplete="new-password" placeholder={smtp.hasPassword ? 'Saved. Type to replace it.' : ''} {...form.field('password')} />
          </div>
          <TextField label="Address it sends from" type="email" autoComplete="off" autoCapitalize="none" placeholder={values.user.includes('@') ? values.user : 'hello@example.com'} {...form.field('from')} hint="Usually has to be an address of that mailbox." />
          <div className="row wrap">
            <Button type="submit" kind="main" busy={form.busy} disabled={!changed || !values.host.trim()}>Save</Button>
            <Button icon={<PaperPlaneTiltIcon size={18} />} disabled={!smtp.host || changed} onClick={test}>Send a test message</Button>
            {smtp.host && <Button kind="quiet" onClick={() => void remove()}>Remove</Button>}
          </div>
        </form>
      )}
    </Section>
  )
}

function Google({ saved }: { saved: AllSettings }) {
  const { google } = saved.private
  const form = useForm({ clientId: google.clientId, clientSecret: '' })
  const { values } = form
  const ready = Boolean(google.clientId && google.hasSecret)
  const changed = values.clientId !== google.clientId || values.clientSecret !== ''
  return (
    <Section title="Google" intro="Lets people connect Gmail with one click, keep files in Google Drive and sign in with Google. Without it, Gmail works with an app password and files are kept inside the mailbox.">
      <div className="form">
        {ready && <Tag tone="good" icon={<CheckCircleIcon size={16} weight="fill" />}>Connected</Tag>}
        {google.fromEnv ? <FromServer what="The Google client" hosted={saved.private.hosted} /> : (
          <form
            className="form" ref={form.ref}
            onSubmit={form.submit(async (v) => {
              const next = putSettings(await api.put<AllSettings>('/admin/settings/google', { clientId: v.clientId, clientSecret: v.clientSecret || undefined }))
              form.setValues({ clientId: next.private.google.clientId, clientSecret: '' })
              toast(next.public.googleConnected ? 'Google is connected.' : 'Saved.', { tone: 'good' })
            })}
          >
            <FormProblem>{form.problem}</FormProblem>
            {/^http:\/\/(?!localhost[:/])/.test(google.redirectUri) && <Notice tone="warn">Google only works with a site that opens with https. {saved.private.address.canChange ? 'Open this page with https first.' : 'Set such an address as APP_URL on the server first.'}</Notice>}
            <ol className="steps">
              <li>In the <a className="link" href="https://console.cloud.google.com/" target="_blank" rel="noreferrer noopener">Google Cloud console</a>, create a project and switch on the <strong>Gmail API</strong> and the <strong>Google Drive API</strong>.</li>
              <li>Open <strong>Google Auth Platform</strong> there and fill in Branding. Under Audience, add every person as a test user.</li>
              <li>Under Clients, create a client of the type <strong>Web application</strong> with this redirect address:<span className="once"><code className="grow">{google.redirectUri}</code><IconButton size="s" label="Copy the address" onClick={() => void copyText(google.redirectUri).then(() => toast('Copied.'))}><CopyIcon size={18} /></IconButton></span></li>
              <li>Paste the client ID and the secret here. Google shows the secret only once.</li>
            </ol>
            <TextField label="Client ID" placeholder="…apps.googleusercontent.com" autoComplete="off" spellCheck={false} {...form.field('clientId')} />
            <PasswordField label="Client secret" autoComplete="new-password" placeholder={google.hasSecret ? 'Saved. Type to replace it.' : ''} {...form.field('clientSecret')} />
            <p className="faint small">While the app is in testing, Google allows 100 people and ends every connection after 7 days. “Publish app” under Audience lifts the 7 days, but people see a warning and 100 stays the limit until Google has reviewed the app.</p>
            <Button type="submit" kind="main" busy={form.busy} disabled={!changed} style={{ alignSelf: 'flex-start' }}>Save</Button>
          </form>
        )}
      </div>
    </Section>
  )
}
