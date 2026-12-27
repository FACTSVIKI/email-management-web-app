import { useRef, useState } from 'react'
import { CircleNotchIcon, KeyIcon, PencilSimpleIcon, PlugsConnectedIcon, SealCheckIcon, SealIcon, TrashIcon, UserIcon } from '@phosphor-icons/react'
import { create } from 'zustand'
import type { Account, AdminAccount } from '@shared/types'
import { reloadAdmin } from '@/lib/admin'
import { api } from '@/lib/api'
import { ago, dateTime, shortDate } from '@/lib/format'
import { AreaField, Button, confirmAction, FormProblem, Modal, TextField, toast, toastError, useForm, type MenuEntry } from '@/ui'
import type { Editor } from '@/parts/HtmlEditor'
import { ColorChoice, Connection, PROVIDER_NAMES, SignatureField, signatureFrom } from '@/pages/settings/Mailboxes'

/** A mailbox, with or without the person it belongs to. */
export type SomeAccount = Account & Partial<Pick<AdminAccount, 'user'>>
type Job = 'connection' | 'details' | 'grant' | 'revoke'
const useJob = create<{ job: Job; account: SomeAccount | null }>(() => ({ job: 'details', account: null }))
export const openJob = (job: Job, account: SomeAccount) => useJob.setState({ job, account })
const close = () => useJob.setState({ account: null })

export const signsIn = (a: Account) => (a.authType === 'oauth' ? 'Google sign-in' : 'Password')
export const savedText = (a: Account) => (a.authType === 'oauth' ? `Google access saved ${ago(a.secretUpdatedAt)}` : `Password saved ${ago(a.secretUpdatedAt)}`)

const useTesting = create<{ ids: number[] }>(() => ({ ids: [] }))
export const useIsTesting = (id: number) => useTesting((s) => s.ids.includes(id))
export async function testAccount(account: SomeAccount) {
  useTesting.setState((s) => ({ ids: [...s.ids, account.id] }))
  try {
    const { ok, problem } = await api.post<{ ok: boolean; problem: string | null }>(`/admin/accounts/${account.id}/test`)
    toast(ok ? `${account.email} is working.` : `${account.email}: ${problem}`, { tone: ok ? 'good' : 'bad' })
  } catch (error) {
    toastError(error)
  } finally {
    useTesting.setState((s) => ({ ids: s.ids.filter((id) => id !== account.id) }))
    void reloadAdmin()
  }
}

export async function removeMailbox(account: SomeAccount) {
  const sure = await confirmAction({
    title: `Remove ${account.email}?`, action: 'Remove mailbox', danger: true, run: () => api.delete(`/admin/accounts/${account.id}`),
    body: `Its saved ${account.authType === 'oauth' ? 'Google access' : 'password'} is deleted${account.verified ? ' and its blue tick is gone' : ''}. The mailbox itself keeps its mail and files.${account.user ? ` ${account.user.name} is told about it.` : ''}`,
  })
  if (!sure) return
  void reloadAdmin()
  toast(`${account.email} is removed.`)
}

export const accountMenu = (a: SomeAccount): MenuEntry[] => [
  { label: 'Test the connection', icon: <PlugsConnectedIcon size={18} />, onSelect: () => void testAccount(a) },
  { label: 'Name, color and signature', icon: <PencilSimpleIcon size={18} />, onSelect: () => openJob('details', a) },
  a.authType === 'password' && { label: a.provider === 'custom' ? 'Password and servers' : 'New password', icon: <KeyIcon size={18} />, onSelect: () => openJob('connection', a) },
  a.verified ? { label: 'Take the blue tick away', icon: <SealIcon size={18} />, onSelect: () => openJob('revoke', a) } : { label: 'Give the blue tick', icon: <SealCheckIcon size={18} />, onSelect: () => openJob('grant', a) },
  a.user && { label: `Open ${a.user.name}`, icon: <UserIcon size={18} />, to: `/admin/users/${a.user.id}` },
  'line',
  { label: 'Remove', icon: <TrashIcon size={18} />, danger: true, onSelect: () => void removeMailbox(a) },
]

export function TestMark({ id }: { id: number }) {
  return useIsTesting(id) ? <CircleNotchIcon size={17} weight="bold" className="spin" aria-label="Testing" /> : null
}

/** The dialogs behind the menu above. A page that uses the menu shows this once. */
export function AccountDialogs() {
  const { job, account } = useJob()
  const title = account && { connection: `Sign in to ${account.email}`, details: account.email, grant: 'Give the blue tick', revoke: 'Take the blue tick away' }[job]
  return (
    <Modal open={account !== null} onClose={close} title={title ?? ''} width={540}>
      {account && (job === 'connection' ? <NewConnection account={account} /> : job === 'details' ? <Details account={account} /> : job === 'grant' ? <Grant account={account} /> : <Revoke account={account} />)}
    </Modal>
  )
}

const done = (text: string) => {
  close()
  void reloadAdmin()
  toast(text, { tone: 'good' })
}

function NewConnection({ account }: { account: SomeAccount }) {
  return (
    <div className="form">
      <p className="dim">{savedText(account)}. It is encrypted and never shown, so it can only be replaced.</p>
      <Connection asAdmin account={account} save={async (values) => { await api.patch(`/admin/accounts/${account.id}`, values); done(`${account.email} is saved.`) }} />
    </div>
  )
}

function Details({ account }: { account: SomeAccount }) {
  const editor = useRef<Editor>(null)
  const [touched, setTouched] = useState(false)
  const form = useForm({ displayName: account.displayName, color: account.color })
  return (
    <form
      className="form" ref={form.ref}
      onSubmit={form.submit(async (v) => {
        await api.patch(`/admin/accounts/${account.id}`, { ...v, ...(touched ? { signature: signatureFrom(editor.current!) } : {}) })
        done('Mailbox saved.')
      })}
    >
      <FormProblem>{form.problem}</FormProblem>
      <dl className="facts">
        <div><dt>Service</dt><dd>{PROVIDER_NAMES[account.provider]}</dd></div>
        <div><dt>Signs in with</dt><dd>{signsIn(account)}{account.username !== account.email && ` as ${account.username}`}</dd></div>
        <div><dt>Saved</dt><dd title={dateTime(account.secretUpdatedAt)}>{ago(account.secretUpdatedAt)}, encrypted</dd></div>
        <div><dt>Servers</dt><dd>{account.imap.host}:{account.imap.port}, {account.smtp.host}:{account.smtp.port}</dd></div>
      </dl>
      <TextField label="Name people see" {...form.field('displayName')} />
      <ColorChoice value={form.values.color} onChange={(color) => form.set('color', color)} />
      <SignatureField editor={editor} start={account.signature} onChange={() => setTouched(true)} />
      <Button type="submit" kind="main" busy={form.busy} style={{ alignSelf: 'flex-end' }}>Save</Button>
    </form>
  )
}

function Grant({ account }: { account: SomeAccount }) {
  const form = useForm({ name: account.displayName || account.user?.name || '', note: '' })
  return (
    <form className="form" ref={form.ref} onSubmit={form.submit(async (v) => { await api.post(`/admin/accounts/${account.id}/verify`, v); done(`${account.email} has the blue tick.`) })}>
      <p className="dim">You confirm that {account.email} belongs to the name below. A request that is still waiting is approved along with it.</p>
      <FormProblem>{form.problem}</FormProblem>
      <TextField label="Name shown with the tick" maxLength={160} {...form.field('name')} />
      <AreaField label="Message to them" rows={2} maxLength={1000} placeholder="Optional" {...form.field('note')} />
      <Button type="submit" kind="main" busy={form.busy} icon={<SealCheckIcon size={18} />} style={{ alignSelf: 'flex-end' }}>Give the tick</Button>
    </form>
  )
}

function Revoke({ account }: { account: SomeAccount }) {
  const form = useForm({ note: '' })
  return (
    <form className="form" ref={form.ref} onSubmit={form.submit(async (v) => { await api.delete(`/admin/accounts/${account.id}/verify`, v); done(`${account.email} no longer has the blue tick.`) })}>
      {account.verified && <p className="dim">{account.email} was verified on {shortDate(account.verified.at)}{account.verified.name && ` as ${account.verified.name}`}. The tick, the badge in their signature and the public page go away at once.</p>}
      <FormProblem>{form.problem}</FormProblem>
      <AreaField label="Why?" rows={2} maxLength={1000} placeholder="Optional. They see this text." {...form.field('note')} />
      <Button type="submit" kind="danger" busy={form.busy} style={{ alignSelf: 'flex-end' }}>Take it away</Button>
    </form>
  )
}
