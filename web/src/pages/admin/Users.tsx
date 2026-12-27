import { useState } from 'react'
import { DotsThreeVerticalIcon, PlusIcon, UsersIcon } from '@phosphor-icons/react'
import { Link, useNavigate } from 'react-router'
import type { AdminUser } from '@shared/types'
import { reloadAdmin, useLabel, useList } from '@/lib/admin'
import { api } from '@/lib/api'
import { ago, count, dateTime } from '@/lib/format'
import { usePhone } from '@/lib/hooks'
import { useSite, useTitle } from '@/lib/site'
import { Avatar, Bones, Button, Empty, FormProblem, IconButton, Modal, NewPassword, openMenu, Problem, Segments, SelectField, SwitchRow, Tag, TextField, Tick, toast, useForm } from '@/ui'
import { CustomFields } from '@/pages/auth/CustomFields'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'
import { Once, Pager, StatusTag, Tools } from './parts'
import { PasswordDialog, setStatus, userMenu } from './userActions'

const FILTERS = ['status', 'role', 'verified', 'sort'] as const

export default function Users() {
  const label = useLabel('users')
  useTitle(label)
  useScene()
  const phone = usePhone()
  const navigate = useNavigate()
  const list = useList<AdminUser>('/admin/users', FILTERS)
  const [adding, setAdding] = useState(false)
  const { data, error, refetch } = list
  return (
    <Panel>
      <PanelHead title={label}><Button kind="main" icon={<PlusIcon size={18} weight="bold" />} onClick={() => setAdding(true)}>{phone ? 'Add' : 'Add user'}</Button></PanelHead>
      <Tools
        list={list} placeholder="Search names and addresses"
        filters={[
          { name: 'status', label: 'Status', options: [{ value: '', label: 'Any status' }, { value: 'active', label: 'Active' }, { value: 'pending', label: 'Waiting' }, { value: 'suspended', label: 'Suspended' }] },
          { name: 'role', label: 'Role', options: [{ value: '', label: 'Any role' }, { value: 'user', label: 'Users' }, { value: 'admin', label: 'Administrators' }] },
          { name: 'verified', label: 'Blue tick', options: [{ value: '', label: 'With or without tick' }, { value: 'yes', label: 'With the blue tick' }] },
          { name: 'sort', label: 'Order', options: [{ value: '', label: 'Newest first' }, { value: 'name', label: 'By name' }, { value: 'seen', label: 'Last sign-in' }, { value: 'sent', label: 'Most mail sent' }] },
        ]}
      />
      <div className="scroll table-wrap" aria-busy={list.isPlaceholderData}>
        {error ? <Problem error={error} retry={() => void refetch()} /> : !data ? <div className="panel-body"><Bones rows={8} height={38} /></div> : !data.items.length ? (
          <Empty icon={<UsersIcon size={36} />} title="Nobody matches" action={list.narrowed && <Button onClick={list.clear}>Show everyone</Button>} />
        ) : (
          <table className="table admin-table">
            <thead><tr><th>Person</th><th>Status</th><th className="right m">Mailboxes</th><th className="right l">Sent</th><th className="l">Last sign-in</th><th className="l">Joined</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {data.items.map((u) => (
                <tr key={u.id} onClick={(e) => !(e.target as Element).closest('a,button') && void navigate(`/admin/users/${u.id}`)} onContextMenu={(e) => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }, userMenu(u, { open: true }), { label: u.name }) }}>
                  <td>
                    <div className="row" style={{ gap: 12 }}>
                      <Avatar name={u.name} src={u.avatar} size={36} />
                      <div className="col">
                        <span className="row" style={{ gap: 6 }}><Link className="cut plain" to={`/admin/users/${u.id}`}><strong>{u.name}</strong></Link>{u.role === 'admin' && <Tag>Admin</Tag>}</span>
                        <span className="faint small cut">{u.email}</span>
                      </div>
                    </div>
                  </td>
                  <td>{u.status === 'pending' ? <Button size="s" kind="main" onClick={() => void setStatus(u, 'active')}>Let in</Button> : <StatusTag status={u.status} />}</td>
                  <td className="right num m"><span className="row" style={{ justifyContent: 'flex-end', gap: 5 }}>{u.counts.verified > 0 && <Tick size={16} label={`${u.counts.verified} verified`} />}{count(u.counts.accounts)}</span></td>
                  <td className="right num l">{count(u.counts.sent)}</td>
                  <td className="l dim">{u.lastLoginAt ? <time title={dateTime(u.lastLoginAt)}>{ago(u.lastLoginAt)}</time> : 'Never'}</td>
                  <td className="l dim"><time title={dateTime(u.createdAt)}>{ago(u.createdAt)}</time></td>
                  <td className="right"><IconButton size="s" label={`Actions for ${u.name}`} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, userMenu(u, { open: true }), { align: 'end', label: u.name })}><DotsThreeVerticalIcon size={19} weight="bold" /></IconButton></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <Pager list={list} />
      <Modal open={adding} onClose={() => setAdding(false)} title="Add a user" width={520}><AddUser close={() => setAdding(false)} /></Modal>
      <PasswordDialog />
    </Panel>
  )
}

interface Created { user: AdminUser; temporaryPassword: string | null; emailed: boolean }

function AddUser({ close }: { close: () => void }) {
  const navigate = useNavigate()
  const canMail = useSite((s) => s.passwordResetByEmail)
  const fields = useSite((s) => s.profileFields)
  const [how, setHow] = useState<'temporary' | 'set'>('temporary')
  const [created, setCreated] = useState<Created | null>(null)
  const form = useForm({ name: '', email: '', password: '', role: 'user', mustChangePassword: true, sendWelcome: canMail, customFields: {} as Record<string, string> })
  const { values, set } = form
  if (created)
    return (
      <div className="form">
        <p className="dim">{created.user.name} can sign in with {created.user.email}.{created.emailed && ' A welcome message with a link to choose a password is on its way.'}{!created.emailed && values.sendWelcome && canMail && ' The welcome message could not be sent, so pass the password on yourself.'}</p>
        {created.temporaryPassword && <Once label="Temporary password" value={created.temporaryPassword} hint="It is shown only now. They choose their own when they sign in." />}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button kind="quiet" onClick={close}>Done</Button>
          <Button kind="main" onClick={() => { close(); void navigate(`/admin/users/${created.user.id}`) }}>Open {created.user.name.split(' ')[0]}</Button>
        </div>
      </div>
    )
  return (
    <form
      className="form" ref={form.ref}
      onSubmit={form.submit(async ({ password, ...v }) => {
        const result = await api.post<Created>('/admin/users', { ...v, ...(how === 'set' ? { password } : { mustChangePassword: true }) })
        void reloadAdmin()
        setCreated(result)
        toast(`${result.user.name} is added.`, { tone: 'good' })
      })}
    >
      <FormProblem>{form.problem}</FormProblem>
      <div className="form-2">
        <TextField label="Name" autoComplete="off" {...form.field('name')} />
        <SelectField label="Role" options={[{ value: 'user', label: 'User' }, { value: 'admin', label: 'Administrator' }]} {...form.field('role')} />
      </div>
      <TextField label="Address to sign in with" type="email" autoComplete="off" autoCapitalize="none" {...form.field('email')} />
      <div className="field">
        <span className="label">Password</span>
        <Segments label="Password" value={how} onChange={setHow} options={[{ value: 'temporary', label: 'Make one up' }, { value: 'set', label: 'Choose it here' }]} />
      </div>
      {how === 'set' && (
        <>
          <NewPassword value={values.password} onChange={(v) => set('password', v)} error={form.errorOf('password')} />
          <SwitchRow title="Ask for a new one at the first sign-in" checked={values.mustChangePassword} onChange={(on) => set('mustChangePassword', on)} />
        </>
      )}
      <CustomFields fields={fields.map((f) => ({ ...f, required: false }))} values={values.customFields} onChange={(v) => set('customFields', v)} errorOf={form.errorOf} />
      {canMail && <SwitchRow title="Send a welcome message" checked={values.sendWelcome} onChange={(on) => set('sendWelcome', on)}>With a link to choose a password. It works for 3 days.</SwitchRow>}
      <Button type="submit" kind="main" busy={form.busy} style={{ alignSelf: 'flex-end' }}>Add user</Button>
    </form>
  )
}
