import { useState } from 'react'
import { EnvelopeSimpleIcon, KeyIcon, LinkIcon, ProhibitIcon, SignOutIcon, TrashIcon, UserCheckIcon, UserIcon } from '@phosphor-icons/react'
import { create } from 'zustand'
import type { AdminUser, UserStatus } from '@shared/types'
import { reloadAdmin } from '@/lib/admin'
import { api } from '@/lib/api'
import { currentMe } from '@/lib/session'
import { useSite } from '@/lib/site'
import { Button, confirmAction, FormProblem, Modal, NewPassword, Segments, SwitchRow, toast, toastError, useForm, type MenuEntry } from '@/ui'
import { Once } from './parts'

export async function setStatus(user: AdminUser, status: UserStatus) {
  if (status === 'suspended') {
    const sure = await confirmAction({ title: `Suspend ${user.name}?`, body: 'They are signed out at once and can’t sign in until you reactivate them. Nothing is deleted.', action: 'Suspend', danger: true, run: () => api.patch(`/admin/users/${user.id}`, { status }) })
    if (!sure) return
  } else {
    try {
      await api.patch(`/admin/users/${user.id}`, { status })
    } catch (error) {
      return toastError(error)
    }
  }
  void reloadAdmin()
  toast(status === 'suspended' ? `${user.name} is suspended.` : user.status === 'pending' ? `${user.name} can sign in now.` : `${user.name} is active again.`, { tone: 'good' })
}

export async function signOutEverywhere(user: AdminUser) {
  const sure = await confirmAction({ title: `Sign ${user.name} out everywhere?`, body: 'Every device has to sign in again.', action: 'Sign out', run: () => api.post(`/admin/users/${user.id}/sign-out`) })
  if (!sure) return
  void reloadAdmin()
  toast(`${user.name} is signed out everywhere.`)
}

export async function deleteUser(user: AdminUser): Promise<boolean> {
  const { accounts, templates, files } = user.counts
  const sure = await confirmAction({
    title: `Delete ${user.name}?`, action: 'Delete user', danger: true, run: () => api.delete(`/admin/users/${user.id}`),
    body: `This removes the account and everything this app keeps for it: ${accounts} saved ${accounts === 1 ? 'mailbox' : 'mailboxes'}, ${templates} ${templates === 1 ? 'template' : 'templates'}, drafts, contacts and settings. ${files ? 'Files stay in the mailboxes they are kept in. ' : ''}Mail at Gmail, Yahoo and so on is not touched. This can’t be undone.`,
  })
  if (sure) {
    void reloadAdmin(user.id)
    toast(`${user.name} is deleted.`)
  }
  return sure
}

const usePasswords = create<{ user: AdminUser | null }>(() => ({ user: null }))
export const givePassword = (user: AdminUser) => usePasswords.setState({ user })

export const userMenu = (user: AdminUser, options: { open?: boolean; deleted?: () => void } = {}): MenuEntry[] => {
  const self = user.id === currentMe()?.id
  return [
    options.open && { label: 'Open', icon: <UserIcon size={18} />, to: `/admin/users/${user.id}` },
    user.status !== 'active' && { label: user.status === 'pending' ? 'Let them in' : 'Reactivate', icon: <UserCheckIcon size={18} />, onSelect: () => void setStatus(user, 'active') },
    { label: user.hasPassword ? 'New password' : 'Give a password', icon: <KeyIcon size={18} />, onSelect: () => givePassword(user) },
    { label: 'Sign out everywhere', icon: <SignOutIcon size={18} />, onSelect: () => void signOutEverywhere(user) },
    !self && 'line',
    !self && user.status === 'active' && { label: 'Suspend', icon: <ProhibitIcon size={18} />, onSelect: () => void setStatus(user, 'suspended') },
    !self && { label: 'Delete', icon: <TrashIcon size={18} />, danger: true, onSelect: () => void deleteUser(user).then((gone) => gone && options.deleted?.()) },
  ]
}

/** Replaces a password. The old one can't be shown to anybody, because only a fingerprint of it is kept. */
export function PasswordDialog() {
  const { user } = usePasswords()
  const close = () => usePasswords.setState({ user: null })
  return <Modal open={user !== null} onClose={close} title={user ? `A new password for ${user.name}` : ''} width={500}>{user && <Passwords key={user.id} user={user} close={close} />}</Modal>
}

function Passwords({ user, close }: { user: AdminUser; close: () => void }) {
  const canMail = useSite((s) => s.passwordResetByEmail)
  const [how, setHow] = useState<'temporary' | 'link' | 'set'>('temporary')
  const [result, setResult] = useState<{ temporaryPassword?: string | null; url?: string; emailed?: boolean } | null>(null)
  const form = useForm({ password: '', mustChange: true })
  if (result)
    return (
      <div className="form">
        {result.temporaryPassword && <Once label="Temporary password" value={result.temporaryPassword} hint={`It is shown only now. Give it to ${user.name} in a safe way. They choose their own when they sign in.`} />}
        {result.url && <Once label="Link" value={result.url} hint={`It works once, for 24 hours.${result.emailed ? ` It was also sent to ${user.email}.` : ' Send it to them yourself.'}`} />}
        {!result.temporaryPassword && !result.url && <p className="dim">The new password is saved. {user.name} was signed out on all devices.</p>}
        <Button kind="main" onClick={close} style={{ alignSelf: 'flex-end' }}>Done</Button>
      </div>
    )
  return (
    <form
      className="form" ref={form.ref}
      onSubmit={form.submit(async (v) => {
        setResult(await api.post(`/admin/users/${user.id}/password`, { how, ...(how === 'set' ? v : {}) }))
        void reloadAdmin()
      })}
    >
      <Segments label="How" value={how} onChange={(v) => { setHow(v); form.setProblem('') }} options={[{ value: 'temporary', label: 'Make one up' }, { value: 'link', label: 'Send a link' }, { value: 'set', label: 'Choose it here' }]} />
      <FormProblem>{form.problem}</FormProblem>
      {how === 'temporary' && <p className="dim">You get a random password to pass on. {user.name} has to replace it at the next sign-in.</p>}
      {how === 'link' && <p className="dim">You get a link that lets {user.name} choose a new password. {canMail ? `It is also sent to ${user.email}. ` : ''}The present password keeps working until then.</p>}
      {how === 'set' && (
        <>
          <NewPassword value={form.values.password} onChange={(v) => form.set('password', v)} error={form.errorOf('password')} label="New password" />
          <SwitchRow title="Ask for a new one at the next sign-in" checked={form.values.mustChange} onChange={(on) => form.set('mustChange', on)} />
        </>
      )}
      {how !== 'link' && <p className="faint small">All devices are signed out. Passwords are stored as one-way fingerprints, so nobody can look up the present one.</p>}
      <Button type="submit" kind="main" busy={form.busy} icon={how === 'link' ? canMail ? <EnvelopeSimpleIcon size={18} /> : <LinkIcon size={18} /> : undefined} style={{ alignSelf: 'flex-end' }}>{how === 'temporary' ? 'Make a password' : how === 'link' ? canMail ? 'Send the link' : 'Make the link' : 'Save password'}</Button>
    </form>
  )
}
