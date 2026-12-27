import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useSearchParams } from 'react-router'
import { AtIcon, CaretDownIcon, GoogleLogoIcon, KeyIcon, PlugsConnectedIcon, PlusIcon, SealCheckIcon, TrashIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { MAILBOX_COLORS } from '@shared/palette'
import type { Account, MailSummary, Provider } from '@shared/types'
import { api } from '@/lib/api'
import { ago, shortDate } from '@/lib/format'
import { mailKeys, reloadMail, reloadSummary, useSummary } from '@/lib/mail'
import { problemText } from '@/lib/problems'
import { queries } from '@/lib/query'
import { useMe } from '@/lib/session'
import { useSite } from '@/lib/site'
import { Bones, Button, confirmAction, Empty, FormProblem, FreeToLeave, LinkButton, Modal, Notice, PasswordField, Problem, SwitchRow, Tag, TextField, Tick, toast, toastError, useForm } from '@/ui'
import { Sortable } from '@/ui/Sortable'
import { connectionProblem, ConnectMailbox, PasswordSteps, ServerFields } from '@/parts/ConnectMailbox'
import { EditorTools, HtmlEditor, NO_MARKS, type Editor } from '@/parts/HtmlEditor'

export const PROVIDER_NAMES: Record<Provider, string> = { gmail: 'Gmail', yahoo: 'Yahoo Mail', yandex: 'Yandex Mail', custom: 'Custom domain' }

const put = (account: Account) => queries.setQueryData<MailSummary>(mailKeys.summary, (s) => s && { ...s, accounts: s.accounts.map((a) => (a.id === account.id ? account : { ...a, isDefault: account.isDefault ? false : a.isDefault })) })

export default function Mailboxes() {
  const summary = useSummary()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const [problem, setProblem] = useState('')
  const max = useSite((s) => s.limits.accountsPerUser)
  const accounts = summary.data?.accounts

  // Links from elsewhere, and Google, come back here with something to show.
  useEffect(() => {
    if (![...params.keys()].length) return
    if (params.has('add')) setAdding(true)
    if (params.has('problem')) setProblem(problemText(params.get('problem')))
    if (params.has('connected')) {
      setOpen(Number(params.get('connected')))
      void reloadMail()
      toast('Your mailbox is connected.', { tone: 'good' })
    }
    setParams({}, { replace: true })
  }, [params, setParams])

  if (summary.isPending) return <Bones rows={5} height={52} />
  if (!accounts) return <Problem error={summary.error} retry={() => void summary.refetch()} />
  const order = (next: Account[]) => {
    queries.setQueryData<MailSummary>(mailKeys.summary, (s) => s && { ...s, accounts: next })
    void api.post('/accounts/order', { ids: next.map((a) => a.id) }).catch((e) => { toastError(e); void reloadSummary() })
  }
  return (
    <div className="col" style={{ gap: 16 }}>
      {problem && <Notice tone="bad" action={<Button size="s" onClick={() => { setProblem(''); setAdding(true) }}>Try again</Button>}>{problem}</Notice>}
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <p className="dim prose">All of these arrive in one inbox. Drag them into the order you like.</p>
        <Button kind="main" icon={<PlusIcon size={17} weight="bold" />} onClick={() => setAdding(true)} disabled={accounts.length >= max} data-tip={accounts.length >= max ? `You can connect up to ${max} mailboxes` : undefined}>Add mailbox</Button>
      </div>
      {accounts.length ? (
        <div className="mailboxes">
          <Sortable items={accounts} idOf={(a) => String(a.id)} onOrder={order} label="Move mailbox">
            {(a, handle) => (
              <div className="mailbox" data-open={open === a.id} style={{ '--c': a.color } as CSSProperties}>
                <i className="corner" />
                <div className="mailbox-line">
                  {handle}
                  <button type="button" className="row grow" style={{ gap: 12, minHeight: 58 }} aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? null : a.id)}>
                    <span className="col grow">
                      <span className="row" style={{ gap: 5 }}><strong className="cut">{a.email}</strong>{a.verified && <Tick size={18} />}</span>
                      <span className="faint small cut">{PROVIDER_NAMES[a.provider]}{a.isDefault && ', used for new messages'}{a.lastSyncAt && a.status === 'ok' && `, checked ${ago(a.lastSyncAt)}`}</span>
                    </span>
                    {a.status !== 'ok' && <Tag tone="bad" icon={<WarningCircleIcon size={15} weight="fill" />}>{a.status === 'auth_error' ? 'Sign-in failed' : 'Not reachable'}</Tag>}
                    <CaretDownIcon size={17} style={{ rotate: open === a.id ? '180deg' : '0deg', transition: 'rotate .2s' }} />
                  </button>
                </div>
                <AnimatePresence initial={false}>
                  {open === a.id && (
                    <motion.div style={{ overflow: 'hidden' }} initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={{ duration: 0.26, ease: [0.2, 0.8, 0.2, 1] }}>
                      <FreeToLeave><Details account={a} closed={() => setOpen(null)} /></FreeToLeave>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
          </Sortable>
        </div>
      ) : (
        <Empty icon={<AtIcon size={36} />} title="No mailboxes yet">Add Gmail, Yahoo, Yandex or an address on your own domain.</Empty>
      )}
      <Modal open={adding} onClose={() => setAdding(false)} title="Add a mailbox" width={540}>
        <ConnectMailbox done={(a) => { setAdding(false); toast(`${a.email} is connected. Its mail is loading.`, { tone: 'good' }) }} />
      </Modal>
    </div>
  )
}

function Details({ account, closed }: { account: Account; closed: () => void }) {
  const me = useMe()
  const editor = useRef<Editor>(null)
  const [touched, setTouched] = useState(false)
  const [testing, setTesting] = useState(false)
  const [changing, setChanging] = useState(false)
  const form = useForm({ displayName: account.displayName, color: account.color })
  const changed = touched || form.values.displayName !== account.displayName || form.values.color !== account.color
  const patch = async (values: object, note?: string) => {
    try {
      put(await api.patch<Account>(`/accounts/${account.id}`, values))
      if (note) toast(note, { tone: 'good' })
    } catch (error) {
      toastError(error)
    }
  }
  const test = async () => {
    setTesting(true)
    try {
      put(await api.post<Account>(`/accounts/${account.id}/test`))
      toast(`${account.email} is working.`, { tone: 'good' })
      void reloadMail()
    } catch (error) {
      toastError(error)
      void reloadSummary()
    } finally {
      setTesting(false)
    }
  }
  const remove = async () => {
    const sure = await confirmAction({
      title: `Remove ${account.email}?`, action: 'Remove mailbox', danger: true,
      body: <>Its mail and files disappear from this app{account.verified ? ', and so does its blue tick' : ''}. Nothing is deleted in the mailbox itself, and you can add it again.</>,
      run: () => api.delete(`/accounts/${account.id}`),
    })
    if (!sure) return
    closed()
    void reloadMail()
    void queries.invalidateQueries({ queryKey: ['files'] })
    toast(`${account.email} is removed.`)
  }
  const google = `/api/auth/google/start?mode=connect&hint=${encodeURIComponent(account.email)}`
  return (
    <div className="mailbox-body">
      {account.status !== 'ok' && (
        <Notice tone="bad" action={account.authType === 'oauth' ? <a className="btn" data-size="s" href={google}>Reconnect</a> : <Button size="s" onClick={() => setChanging(true)}>New password</Button>}>{account.statusMessage ?? 'This mailbox could not be reached.'}</Notice>
      )}
      <form
        className="form" ref={form.ref}
        onSubmit={form.submit(async (v) => {
          put(await api.patch<Account>(`/accounts/${account.id}`, { ...v, ...(touched ? { signature: signatureFrom(editor.current!) } : {}) }))
          setTouched(false)
          toast('Mailbox saved.', { tone: 'good' })
        })}
      >
        <FormProblem>{form.problem}</FormProblem>
        <TextField label="Name people see" placeholder={me.name} {...form.field('displayName')} />
        <ColorChoice value={form.values.color} onChange={(color) => form.set('color', color)} />
        <SignatureField editor={editor} start={account.signature} onChange={() => setTouched(true)} />
        <Button type="submit" kind="main" busy={form.busy} disabled={!changed} style={{ alignSelf: 'flex-start' }}>Save changes</Button>
      </form>
      <div className="rule" />
      {account.verified ? (
        <SwitchRow title="Show the verified badge under my signature" checked={account.badgeInSignature} onChange={(on) => void patch({ badgeInSignature: on })}>
          Verified {shortDate(account.verified.at)}{account.verified.name && ` as ${account.verified.name}`}. The badge links to <a className="link" href={`/verified/${account.verified.code}`} target="_blank" rel="noreferrer">a page that confirms it</a>.
        </SwitchRow>
      ) : (
        <div className="switch-row" style={{ cursor: 'default' }}>
          <div className="col" style={{ gap: 2 }}><span className="label">Blue tick</span><span className="small faint">This address isn’t verified yet.</span></div>
          <LinkButton size="s" to={`/verification?for=${account.id}`} icon={<SealCheckIcon size={17} />}>Request it</LinkButton>
        </div>
      )}
      <SwitchRow title="Use this mailbox for new messages" checked={account.isDefault} disabled={account.isDefault} onChange={() => void patch({ isDefault: true }, `New messages now come from ${account.email}.`)} />
      <div className="rule" />
      <p className="faint small">
        {account.authType === 'oauth' ? `Connected with Google sign-in${account.hasDrive ? ', including Drive' : '. Drive is not included'}.` : `Password saved ${ago(account.secretUpdatedAt)}, encrypted.`} Incoming {account.imap.host}:{account.imap.port}, outgoing {account.smtp.host}:{account.smtp.port}.
      </p>
      <div className="row wrap">
        <Button size="s" icon={<PlugsConnectedIcon size={17} />} busy={testing} onClick={() => void test()}>Test connection</Button>
        {account.authType === 'oauth' ? <a className="btn" data-size="s" href={google}><GoogleLogoIcon size={17} weight="bold" />Reconnect</a> : <Button size="s" icon={<KeyIcon size={17} />} onClick={() => setChanging(true)}>{account.provider === 'custom' ? 'Change password or servers' : 'Change password'}</Button>}
        <Button size="s" kind="quiet" icon={<TrashIcon size={17} />} onClick={() => void remove()} style={{ marginLeft: 'auto' }}>Remove</Button>
      </div>
      <Modal open={changing} onClose={() => setChanging(false)} title={`Sign in to ${account.email}`} width={540}>
        <Connection account={account} save={async (v) => { put(await api.patch<Account>(`/accounts/${account.id}`, v)); setChanging(false); toast('The mailbox is connected again.', { tone: 'good' }); void reloadMail() }} />
      </Modal>
    </div>
  )
}

export function ColorChoice({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <div className="field">
      <span className="label">Color</span>
      <div className="row wrap" role="radiogroup" aria-label="Color">
        {MAILBOX_COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={c} className="swatch" style={{ background: c }} onClick={() => onChange(c)} />)}
      </div>
    </div>
  )
}

export function SignatureField({ editor, start, onChange }: { editor: RefObject<Editor | null>; start: string; onChange: () => void }) {
  const [marks, setMarks] = useState(NO_MARKS)
  return (
    <div className="field">
      <span className="label">Signature</span>
      <div className="signature">
        <EditorTools editor={editor} marks={marks} short />
        <div className="signature-paper"><HtmlEditor ref={editor} start={start} label="Signature" pictures="inline" placeholder="Added under every message from this mailbox" onChange={onChange} onMarks={setMarks} /></div>
      </div>
    </div>
  )
}
/** What to save: nothing at all when only empty lines are left. */
export const signatureFrom = (editor: Editor) => {
  const html = editor.html()
  return editor.doc()?.body.textContent?.trim() || /<(img|hr|table)/i.test(html) ? html : ''
}

/** A new password, and for custom domains also the servers. Shared with the admin panel. */
export function Connection({ account, save, asAdmin }: { account: Account; save: (values: Record<string, unknown>) => Promise<void>; asAdmin?: boolean }) {
  const form = useForm({ password: '', username: account.username === account.email ? '' : account.username, imap: account.imap, smtp: account.smtp, skipCheck: false })
  const custom = account.provider === 'custom'
  return (
    <form
      className="form" ref={form.ref}
      onSubmit={form.submit(async (v) => {
        try {
          await save({ ...(v.password ? { password: v.password } : {}), ...(custom ? { username: v.username || account.email, imap: v.imap, smtp: v.smtp } : {}), ...(asAdmin ? { skipCheck: v.skipCheck } : {}) })
        } catch (error) {
          const both = connectionProblem(error)
          throw both ? new Error(both) : error
        }
      })}
    >
      <FormProblem>{form.problem}</FormProblem>
      {!asAdmin && <PasswordSteps provider={account.provider} />}
      <PasswordField label={custom ? 'Mailbox password' : 'App password'} autoComplete="off" {...form.field('password')} hint={custom ? 'Leave empty to keep the saved one.' : undefined} />
      {custom && (
        <>
          <TextField label={<>Username <span className="faint">(if it isn’t the address)</span></>} autoCapitalize="none" spellCheck={false} {...form.field('username')} />
          <ServerFields kind="imap" value={form.values.imap} onChange={(v) => form.set('imap', v)} errorOf={form.errorOf} />
          <ServerFields kind="smtp" value={form.values.smtp} onChange={(v) => form.set('smtp', v)} errorOf={form.errorOf} />
        </>
      )}
      {asAdmin && <SwitchRow title="Save without signing in first" checked={form.values.skipCheck} onChange={(on) => form.set('skipCheck', on)}>Stored as entered, even if the server refuses it.</SwitchRow>}
      <Button type="submit" kind="main" busy={form.busy} disabled={!custom && !form.values.password} style={{ alignSelf: 'flex-start' }}>{form.busy ? 'Signing in to the mailbox…' : 'Save'}</Button>
    </form>
  )
}
