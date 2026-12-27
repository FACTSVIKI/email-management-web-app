import { useState, type CSSProperties, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { AddressBookIcon, ArrowLeftIcon, AtIcon, CameraIcon, CopyIcon, DotsThreeVerticalIcon, FolderOpenIcon, KeyIcon, LayoutIcon, PencilSimpleIcon, PlusIcon, SignOutIcon, TrashIcon, UploadSimpleIcon } from '@phosphor-icons/react'
import type { AdminUser, AdminUserDetail, TemplateSummary } from '@shared/types'
import { reloadAdmin } from '@/lib/admin'
import { api, formOf, sendForm } from '@/lib/api'
import { pickFiles, squarePhoto } from '@/lib/files'
import { ago, count, dateTime, plural, shortDate, size } from '@/lib/format'
import { usePhone } from '@/lib/hooks'
import { KIND_ICONS, kindOf } from '@/lib/kinds'
import { useMe } from '@/lib/session'
import { useSite, useTitle } from '@/lib/site'
import type { TemplateScope } from '@/lib/templates'
import { askFor, Avatar, Bones, Button, Chips, confirmAction, dismissToast, Empty, FormProblem, IconButton, Modal, openMenu, Problem, SelectField, Tag, TextField, Tick, toast, toastError, useForm } from '@/ui'
import { ConnectMailbox } from '@/parts/ConnectMailbox'
import { Section } from '@/parts/Section'
import { TemplateThumb } from '@/parts/TemplateThumb'
import { CustomFields } from '@/pages/auth/CustomFields'
import { PROVIDER_NAMES } from '@/pages/settings/Mailboxes'
import { ImportTemplate } from '@/pages/templates/ImportTemplate'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'
import { AccountDialogs, accountMenu, openJob, savedText, TestMark } from './accountActions'
import { ActivityLine } from './events'
import { DayBars } from './charts'
import { HealthTag, StatusTag } from './parts'
import { newTemplateMenu } from './newTemplate'
import { deleteUser, givePassword, PasswordDialog, setStatus, signOutEverywhere, userMenu } from './userActions'

const TABS = [
  { key: 'profile', label: 'Profile' },
  { key: 'sign-in', label: 'Sign-in' },
  { key: 'mailboxes', label: 'Mailboxes' },
  { key: 'templates', label: 'Templates' },
  { key: 'files', label: 'Files' },
  { key: 'contacts', label: 'Contacts' },
  { key: 'activity', label: 'Activity' },
] as const
type Tab = (typeof TABS)[number]['key']

/** Everything this app knows about one person, and everything that can be done for them. */
export default function User() {
  const { id = '', tab = 'profile' } = useParams()
  const phone = usePhone()
  const navigate = useNavigate()
  const { data, error, refetch } = useQuery({ queryKey: ['admin', 'user', id], queryFn: () => api.get<AdminUserDetail>(`/admin/users/${id}`) })
  useTitle(data?.user.name ?? 'User')
  useScene()
  if (!TABS.some((t) => t.key === tab)) return <Navigate to={`/admin/users/${id}`} replace />
  const user = data?.user
  const amounts: Partial<Record<Tab, number>> = data ? { mailboxes: data.accounts.length, templates: data.templates.length, files: user!.counts.files, contacts: data.contacts.length } : {}
  return (
    <Panel>
      <PanelHead title={user ? <span className="row" style={{ gap: 12 }}><Avatar name={user.name} src={user.avatar} size={phone ? 32 : 40} /><span className="cut">{user.name}</span>{user.role === 'admin' && <Tag>Admin</Tag>}{user.status !== 'active' && <StatusTag status={user.status} />}</span> : 'User'} lead={<IconButton label="Back to all users" onClick={() => void navigate('/admin/users')}><ArrowLeftIcon size={21} /></IconButton>}>
        {user && user.status !== 'active' && !phone && <Button kind="main" onClick={() => void setStatus(user, 'active')}>{user.status === 'pending' ? 'Let them in' : 'Reactivate'}</Button>}
        {user && <IconButton label="Actions" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, userMenu(user, { deleted: () => void navigate('/admin/users', { replace: true }) }), { align: 'end', label: user.name })}><DotsThreeVerticalIcon size={21} weight="bold" /></IconButton>}
      </PanelHead>
      <Chips label="About this person" current={tab}>
        {TABS.map((t) => <Link key={t.key} to={`/admin/users/${id}${t.key === 'profile' ? '' : `/${t.key}`}`} replace className="chip" aria-current={t.key === tab ? 'page' : undefined}>{t.label}{amounts[t.key] ? <span className="num" style={{ opacity: 0.7 }}>{count(amounts[t.key]!)}</span> : null}</Link>)}
      </Chips>
      <div className="scroll">
        <div className="panel-body page">
          {error ? <Problem error={error} retry={() => void refetch()} /> : !data ? <Bones rows={7} height={34} /> : <Page key={tab} tab={tab as Tab} data={data} />}
        </div>
      </div>
      <PasswordDialog />
      <AccountDialogs />
    </Panel>
  )
}

function Page({ tab, data }: { tab: Tab; data: AdminUserDetail }) {
  switch (tab) {
    case 'profile': return <Profile key={data.user.id} data={data} />
    case 'sign-in': return <SignIn data={data} />
    case 'mailboxes': return <Mailboxes data={data} />
    case 'templates': return <Templates data={data} />
    case 'files': return <Files data={data} />
    case 'contacts': return <Contacts data={data} />
    case 'activity': return data.activity.length ? <ul className="events">{data.activity.map((e) => <ActivityLine key={e.id} entry={e} when={ago} about={`${data.user.name} <${data.user.email}>`} />)}</ul> : <Empty title="Nothing has happened yet" />
  }
}

/* ---------- Profile ---------- */

function Profile({ data: { user, sent, drafts } }: { data: AdminUserDetail }) {
  const me = useMe()
  const navigate = useNavigate()
  const fields = useSite((s) => s.profileFields)
  const [picture, setPicture] = useState(false)
  const form = useForm({ name: user.name, email: user.email, role: user.role as string, customFields: user.customFields })
  const { values } = form
  const changed = values.name !== user.name || values.email !== user.email || values.role !== user.role || JSON.stringify(values.customFields) !== JSON.stringify(user.customFields)
  const choose = async () => {
    const [file] = await pickFiles({ accept: 'image/*' })
    if (!file) return
    setPicture(true)
    await squarePhoto(file).then((photo) => api.post(`/admin/users/${user.id}/avatar`, formOf({ file: photo }))).then(() => reloadAdmin(), toastError)
    setPicture(false)
  }
  // The server only names the days on which something was sent.
  const amounts = new Map(sent.map((s) => [s.day, s.count]))
  const days = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - (29 - i) * 86_400_000).toISOString().slice(0, 10)).map((day) => ({ day, count: amounts.get(day) ?? 0 }))
  const facts = [
    ['Joined', dateTime(user.createdAt)],
    ['Last sign-in', user.lastLoginAt ? `${dateTime(user.lastLoginAt)}${user.lastLoginIp ? `, from ${user.lastLoginIp.replace(/^::ffff:/, '')}` : ''}` : 'Never'],
    ['Messages sent', count(user.counts.sent)],
    ['Unsent drafts', count(drafts)],
  ]
  return (
    <>
      <Section title="Profile" intro="Changes show for them at once.">
        <div className="row" style={{ gap: 16, marginBottom: 20 }}>
          <Avatar name={user.name} src={user.avatar} size={72} />
          <Button size="s" icon={<CameraIcon size={17} />} busy={picture} onClick={() => void choose()}>{user.avatar ? 'Change picture' : 'Add a picture'}</Button>
        </div>
        <form
          className="form" ref={form.ref}
          onSubmit={form.submit(async (v) => {
            const next = await api.patch<AdminUser>(`/admin/users/${user.id}`, v)
            form.setValues({ name: next.name, email: next.email, role: next.role, customFields: next.customFields })
            void reloadAdmin()
            toast('Profile saved.', { tone: 'good' })
          })}
        >
          <FormProblem>{form.problem}</FormProblem>
          <div className="form-2">
            <TextField label="Name" autoComplete="off" {...form.field('name')} />
            <SelectField label="Role" options={[{ value: 'user', label: 'User' }, { value: 'admin', label: 'Administrator' }]} {...form.field('role')} hint={values.role === 'admin' ? 'Can do everything in this panel.' : undefined} />
          </div>
          <TextField label="Sign-in address" type="email" autoComplete="off" autoCapitalize="none" {...form.field('email')} />
          <CustomFields fields={fields.map((f) => ({ ...f, required: false }))} values={values.customFields} onChange={(v) => form.set('customFields', v)} errorOf={form.errorOf} />
          <Button type="submit" kind="main" busy={form.busy} disabled={!changed} style={{ alignSelf: 'flex-start' }}>Save profile</Button>
        </form>
      </Section>
      <Section title="Use" intro="Counts and dates only. What they write and receive can’t be read here.">
        <dl className="facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        <p className="label" style={{ margin: '18px 0 8px' }}>Messages sent in the last 30 days</p>
        <DayBars data={days} one="message" />
      </Section>
      {user.id !== me.id && (
        <Section title="Access" intro={user.status === 'suspended' ? 'This person can’t sign in at the moment.' : 'Suspending keeps everything and only blocks the way in. Deleting is final.'}>
          <div className="row wrap">
            {user.status === 'active' ? <Button onClick={() => void setStatus(user, 'suspended')}>Suspend</Button> : <Button kind="main" onClick={() => void setStatus(user, 'active')}>{user.status === 'pending' ? 'Let them in' : 'Reactivate'}</Button>}
            <Button kind="danger" icon={<TrashIcon size={18} />} onClick={() => void deleteUser(user).then((gone) => gone && navigate('/admin/users', { replace: true }))}>Delete user</Button>
          </div>
        </Section>
      )}
    </>
  )
}

/* ---------- Signing in ---------- */

function SignIn({ data: { user, sessions } }: { data: AdminUserDetail }) {
  const off = async () => {
    const sure = await confirmAction({ title: `Turn off 2-step verification for ${user.name}?`, body: 'Do this when they have lost their phone and their recovery codes, and you are sure it is them. They are told about it.', action: 'Turn it off', danger: true, run: () => api.post(`/admin/users/${user.id}/two-factor/disable`) })
    if (!sure) return
    void reloadAdmin()
    toast('2-step verification is off.')
  }
  return (
    <>
      <Section title="Password" intro="Kept as a one-way fingerprint. Nobody can look it up, so it can only be replaced.">
        <div className="setting-line">
          <div className="grow"><strong>{user.hasPassword ? 'A password is set' : 'No password'}</strong><p className="dim small">{user.mustChangePassword ? 'They have to choose a new one at the next sign-in.' : user.hasPassword ? 'It works until they or you replace it.' : 'This person signs in with Google.'}</p></div>
          <Button icon={<KeyIcon size={18} />} onClick={() => givePassword(user)}>{user.hasPassword ? 'New password' : 'Give a password'}</Button>
        </div>
      </Section>
      <Section title="2-step verification">
        <div className="setting-line">
          <div className="grow"><strong>{user.twoFactor ? 'On' : 'Off'}</strong><p className="dim small">{user.twoFactor ? 'Signing in needs a code from their phone as well.' : 'Only they can turn it on, because it needs their phone.'}</p></div>
          {user.twoFactor && <Button onClick={() => void off()}>Turn off</Button>}
        </div>
        {user.googleLinked && <div className="setting-line"><div className="grow"><strong>Google sign-in</strong><p className="dim small">They can also sign in with their Google account.</p></div></div>}
      </Section>
      <Section title="Signed in now" intro="Devices that can open this account without a password.">
        {sessions.length ? (
          <>
            <ul className="lines">{sessions.map((s, i) => <li key={i} className="line"><span className="col grow"><span className="cut">{s.device}</span><span className="faint small">Last active {ago(s.lastSeenAt)}{s.ip && `, from ${s.ip.replace(/^::ffff:/, '')}`}</span></span><span className="faint small">since {shortDate(s.createdAt)}</span></li>)}</ul>
            <Button icon={<SignOutIcon size={18} />} style={{ marginTop: 14 }} onClick={() => void signOutEverywhere(user)}>Sign out everywhere</Button>
          </>
        ) : <p className="dim">Not signed in anywhere.</p>}
      </Section>
    </>
  )
}

/* ---------- Mailboxes ---------- */

const Bar = ({ text, children }: { text: string; children: ReactNode }) => <div className="row wrap" style={{ justifyContent: 'space-between', marginBottom: 14 }}><p className="dim prose">{text}</p>{children}</div>

function Mailboxes({ data: { user, accounts, verifications } }: { data: AdminUserDetail }) {
  const [adding, setAdding] = useState(false)
  return (
    <>
      <Bar text="Passwords and Google access are saved encrypted. You can test and replace them, but not read them."><Button kind="main" icon={<PlusIcon size={17} weight="bold" />} onClick={() => setAdding(true)}>Add mailbox</Button></Bar>
      {accounts.length ? (
        <div className="mailboxes">
          {accounts.map((a) => (
            <div key={a.id}>
              <div className="mailbox" style={{ '--c': a.color } as CSSProperties}>
                <i className="corner" />
                <div className="mailbox-line" style={{ paddingLeft: 24, minHeight: 66 }}>
                  <button type="button" className="col grow" onClick={() => openJob('details', a)}>
                    <span className="row" style={{ gap: 5 }}><strong className="cut">{a.email}</strong>{a.verified && <Tick size={18} label={`Verified as ${a.verified.name}`} />}</span>
                    <span className="faint small">{PROVIDER_NAMES[a.provider]}. {savedText(a)}.</span>
                    {a.status !== 'ok' && a.statusMessage && <span className="small" style={{ color: '#ffb4ae' }}>{a.statusMessage}</span>}
                  </button>
                  <TestMark id={a.id} />
                  <span className="s-only"><HealthTag account={a} /></span>
                  <IconButton label={`Actions for ${a.email}`} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, accountMenu(a), { align: 'end', label: a.email })}><DotsThreeVerticalIcon size={20} weight="bold" /></IconButton>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : <Empty icon={<AtIcon size={36} />} title="No mailboxes">{user.name} hasn’t connected one yet. You can do it for them.</Empty>}
      {verifications.length > 0 && (
        <Section title="Requests for the blue tick">
          <ul className="lines">{verifications.map((r) => <li key={r.id}><Link className="line" to={`/admin/verification?request=${r.id}&status=all`}><span className="col grow"><span className="cut">{r.accountEmail}</span><span className="faint small cut">as {r.fullName}, {ago(r.createdAt)}</span></span><Tag tone={r.status === 'approved' ? 'good' : r.status === 'pending' ? 'warn' : undefined}>{{ pending: 'Waiting', approved: 'Approved', rejected: 'Declined', canceled: 'Taken back' }[r.status]}</Tag></Link></li>)}</ul>
        </Section>
      )}
      <Modal open={adding} onClose={() => setAdding(false)} title={`Add a mailbox for ${user.name}`} width={540}>
        <ConnectMailbox admin endpoint={`/admin/users/${user.id}/accounts`} done={(a) => { setAdding(false); void reloadAdmin(); toast(`${a.email} is connected.`, { tone: 'good' }) }} />
      </Modal>
    </>
  )
}

/* ---------- Templates ---------- */

export const personScope = (id: string | number): TemplateScope => ({ load: `/admin/users/${id}/templates`, save: `/admin/users/${id}/templates`, home: `/admin/users/${id}/templates`, kind: 'person' })

function Templates({ data: { user, templates } }: { data: AdminUserDetail }) {
  const navigate = useNavigate()
  const scope = personScope(user.id)
  const [importing, setImporting] = useState(false)
  const remove = async (t: TemplateSummary) => {
    if (!(await confirmAction({ title: `Delete ${t.name}?`, body: `${user.name} can’t use it any more.`, action: 'Delete template', danger: true, run: () => api.delete(`/admin/templates/${t.id}`) }))) return
    void reloadAdmin()
    toast(`${t.name} is deleted.`)
  }
  const share = async (t: TemplateSummary) => {
    try {
      await api.post(`/admin/templates/${t.id}/copy`)
      void reloadAdmin()
      toast(`${t.name} is now also a ready-made template.`, { tone: 'good', action: { label: 'Show', run: () => void navigate('/admin/templates') } })
    } catch (error) {
      toastError(error)
    }
  }
  return (
    <>
      <Bar text={`Templates ${user.name} made, or that you add here for them.`}><Button kind="main" icon={<PlusIcon size={17} weight="bold" />} aria-haspopup="menu" onClick={(e) => newTemplateMenu(e.currentTarget, scope, navigate, () => setImporting(true))}>New template</Button></Bar>
      {templates.length ? (
        <div className="thumbs">
          {templates.map((t) => (
            <div key={t.id} className="thumb-card template-card">
              <button type="button" aria-label={`Edit ${t.name}`} onClick={() => void navigate(`${scope.home}/${t.id}`)}><TemplateThumb template={t} from={scope.load} /></button>
              <div className="row">
                <div className="col grow"><span className="cut">{t.name}</span><span className="small faint cut" style={{ fontWeight: 400 }}>Edited {ago(t.updatedAt)}</span></div>
                <IconButton size="s" label={`Actions for ${t.name}`} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, [
                  { label: 'Edit', icon: <PencilSimpleIcon size={18} />, onSelect: () => void navigate(`${scope.home}/${t.id}`) },
                  { label: 'Copy to the ready-made ones', icon: <CopyIcon size={18} />, onSelect: () => void share(t) },
                  'line',
                  { label: 'Delete', icon: <TrashIcon size={18} />, danger: true, onSelect: () => void remove(t) },
                ], { align: 'end', label: t.name })}><DotsThreeVerticalIcon size={18} weight="bold" /></IconButton>
              </div>
            </div>
          ))}
        </div>
      ) : <Empty icon={<LayoutIcon size={36} />} title="No templates of their own">Ready-made templates are there for everybody and don’t show up here.</Empty>}
      <ImportTemplate open={importing} close={() => setImporting(false)} scope={scope} />
    </>
  )
}

/* ---------- Files ---------- */

function Files({ data: { user, accounts, files } }: { data: AdminUserDetail }) {
  const [adding, setAdding] = useState(false)
  const rename = (f: AdminUserDetail['files'][number]) => void askFor({ title: 'Rename file', action: 'Rename', input: { label: 'Name', value: f.name, select: 'name' }, run: (name) => api.put(`/admin/data/files/${f.id}`, { name }) }).then((name) => { if (name) void reloadAdmin() })
  const remove = async (f: AdminUserDetail['files'][number]) => {
    if (!(await confirmAction({ title: `Delete ${f.name}?`, body: `It goes to the bin of ${f.accountEmail}.`, action: 'Delete file', danger: true, run: () => api.delete(`/admin/data/files/${f.id}`) }))) return
    void reloadAdmin()
    toast(`${f.name} is in the bin.`)
  }
  return (
    <>
      <Bar text="Files kept inside their mailboxes. You see names and sizes, not what is in them."><Button kind="main" icon={<UploadSimpleIcon size={17} weight="bold" />} disabled={!accounts.length} onClick={() => setAdding(true)}>Add a file</Button></Bar>
      {files.length ? (
        <ul className="lines">
          {files.map((f) => {
            const Mark = KIND_ICONS[kindOf(f)]
            return (
              <li key={f.id} className="line">
                <Mark size={24} />
                <span className="col grow"><span className="cut">{f.name}</span><span className="faint small cut">{size(f.size)}, in {f.accountEmail}, {ago(f.modifiedAt)}</span></span>
                <IconButton size="s" label={`Rename ${f.name}`} onClick={() => rename(f)}><PencilSimpleIcon size={18} /></IconButton>
                <IconButton size="s" label={`Delete ${f.name}`} onClick={() => void remove(f)}><TrashIcon size={18} /></IconButton>
              </li>
            )
          })}
        </ul>
      ) : <Empty icon={<FolderOpenIcon size={36} />} title="No files">{accounts.length ? 'Files in Google Drive are not listed here, because they stay between them and Google.' : 'Files are kept in a mailbox, so they need one first.'}</Empty>}
      <Modal open={adding} onClose={() => setAdding(false)} title={`Add a file for ${user.name}`}><AddFile user={user} accounts={accounts} close={() => setAdding(false)} /></Modal>
    </>
  )
}

function AddFile({ user, accounts, close }: { user: AdminUser; accounts: AdminUserDetail['accounts']; close: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const form = useForm({ accountId: String((accounts.find((a) => a.isDefault) ?? accounts[0])?.id ?? '') })
  return (
    <form
      className="form" ref={form.ref}
      onSubmit={form.submit(async ({ accountId }) => {
        if (!file) return form.setProblem('Choose a file first.')
        const note = toast(`Adding ${file.name}…`, { busy: true, duration: Infinity })
        try {
          await sendForm('POST', `/admin/users/${user.id}/files`, formOf({ accountId, file })).done
        } finally {
          dismissToast(note)
        }
        void reloadAdmin()
        toast(`${file.name} is in their files.`, { tone: 'good' })
        close()
      })}
    >
      <FormProblem>{form.problem || form.errorOf('file')}</FormProblem>
      <SelectField label="Keep it in" options={accounts.map((a) => ({ value: String(a.id), label: a.email }))} {...form.field('accountId')} />
      <button type="button" className="drop-box" onClick={() => void pickFiles().then(([f]) => f && setFile(f))} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]) }}>
        <UploadSimpleIcon size={30} />
        <strong>{file ? file.name : 'Choose a file or drop it here'}</strong>
        {file && <span className="small faint">{size(file.size)}</span>}
      </button>
      <Button type="submit" kind="main" busy={form.busy} disabled={!file} style={{ alignSelf: 'flex-end' }}>Add file</Button>
    </form>
  )
}

/* ---------- Contacts ---------- */

type Contact = AdminUserDetail['contacts'][number]

function Contacts({ data: { user, contacts } }: { data: AdminUserDetail }) {
  const [open, setOpen] = useState<Contact | 'new' | null>(null)
  const remove = async (c: Contact) => {
    if (!(await confirmAction({ title: `Delete ${c.name || c.email}?`, body: 'It is no longer suggested when they write a message.', action: 'Delete contact', danger: true, run: () => api.delete(`/admin/data/contacts/${c.id}`) }))) return
    void reloadAdmin()
  }
  return (
    <>
      <Bar text="Addresses that are suggested to them when they write."><Button kind="main" icon={<PlusIcon size={17} weight="bold" />} onClick={() => setOpen('new')}>Add contact</Button></Bar>
      {contacts.length ? (
        <ul className="lines">
          {contacts.map((c) => (
            <li key={c.id} className="line">
              <Avatar name={c.name || c.email} size={34} />
              <span className="col grow"><span className="cut">{c.name || c.email}</span><span className="faint small cut">{c.name && `${c.email}, `}{c.uses ? `written to ${plural(c.uses, 'time')}` : 'not written to yet'}</span></span>
              <IconButton size="s" label={`Edit ${c.name || c.email}`} onClick={() => setOpen(c)}><PencilSimpleIcon size={18} /></IconButton>
              <IconButton size="s" label={`Delete ${c.name || c.email}`} onClick={() => void remove(c)}><TrashIcon size={18} /></IconButton>
            </li>
          ))}
        </ul>
      ) : <Empty icon={<AddressBookIcon size={36} />} title="No contacts">People they write to are added by themselves.</Empty>}
      <Modal open={open !== null} onClose={() => setOpen(null)} title={open === 'new' ? 'Add a contact' : 'Edit contact'} width={440}>{open && <EditContact userId={user.id} contact={open === 'new' ? null : open} close={() => setOpen(null)} />}</Modal>
    </>
  )
}

function EditContact({ userId, contact, close }: { userId: number; contact: Contact | null; close: () => void }) {
  const form = useForm({ name: contact?.name ?? '', email: contact?.email ?? '' })
  return (
    <form className="form" ref={form.ref} onSubmit={form.submit(async (v) => { await (contact ? api.put(`/admin/data/contacts/${contact.id}`, v) : api.post('/admin/data/contacts', { ...v, userId })); void reloadAdmin(); close() })}>
      <FormProblem>{form.problem}</FormProblem>
      <TextField label="Name" autoComplete="off" {...form.field('name')} />
      <TextField label="Address" type="email" autoComplete="off" autoCapitalize="none" {...form.field('email')} />
      <Button type="submit" kind="main" busy={form.busy} style={{ alignSelf: 'flex-end' }}>Save contact</Button>
    </form>
  )
}
