import { useEffect, useState, type CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { ClockIcon, FilePdfIcon, ImageIcon, PaperclipIcon, XIcon } from '@phosphor-icons/react'
import type { Account, VerificationRequest } from '@shared/types'
import { api, formOf } from '@/lib/api'
import { pickFiles } from '@/lib/files'
import { ago, shortDate, size } from '@/lib/format'
import { useSummary } from '@/lib/mail'
import { queries } from '@/lib/query'
import { useMe } from '@/lib/session'
import { useSite, useTitle } from '@/lib/site'
import { AreaField, Bones, Button, confirmAction, Empty, FormProblem, IconButton, LinkButton, Modal, Problem, SelectField, Tag, TextField, Tick, toast, useForm } from '@/ui'
import { Section } from '@/parts/Section'
import { PROVIDER_NAMES } from '@/pages/settings/Mailboxes'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'

const reload = () => queries.invalidateQueries({ queryKey: ['verification'] })

/** Where people ask for the blue tick, and see how their request is doing. */
export default function Verification() {
  useTitle('Verification')
  useScene()
  const me = useMe()
  const rules = useSite((s) => s.verification)
  const summary = useSummary()
  const accounts = summary.data?.accounts
  const requests = useQuery({ queryKey: ['verification'], queryFn: () => api.get<VerificationRequest[]>('/verification') })
  const [params, setParams] = useSearchParams()
  const [asking, setAsking] = useState<Account | null>(null)
  const wanted = Number(params.get('for'))
  useEffect(() => {
    if (!wanted || !accounts || !requests.data) return
    const account = accounts.find((a) => a.id === wanted)
    if (account && !account.verified && !requests.data.some((r) => r.accountId === wanted && r.status === 'pending') && rules.enabled) setAsking(account)
    setParams({}, { replace: true })
  }, [wanted, accounts, requests.data])

  const cancel = async (r: VerificationRequest) => {
    const sure = await confirmAction({ title: 'Take the request back?', body: 'The documents you attached are deleted. You can ask again at any time.', action: 'Take it back', run: () => api.post(`/verification/${r.id}/cancel`) })
    if (sure) void reload()
  }
  const example = accounts?.find((a) => a.verified) ?? accounts?.[0]
  return (
    <Panel>
      <PanelHead title="Verification" />
      <div className="scroll">
        <div className="panel-body page">
          <Section title="Your addresses" intro="The blue tick shows that an administrator has checked who is behind an address.">
            {requests.error || summary.error ? <Problem error={requests.error ?? summary.error} retry={() => { void requests.refetch(); void summary.refetch() }} /> : !accounts || !requests.data ? <Bones rows={3} height={52} /> : !accounts.length ? (
              <Empty title="Connect a mailbox first" action={<LinkButton to="/settings/mailboxes?add" kind="main">Add a mailbox</LinkButton>}>The tick belongs to an email address, so there has to be one.</Empty>
            ) : (
              <div className="mailboxes">
                {accounts.map((a) => {
                  const last = requests.data.find((r) => r.accountId === a.id)
                  return (
                    <div key={a.id}>
                      <div className="mailbox" style={{ '--c': a.color } as CSSProperties}>
                        <i className="corner" />
                        <div className="mailbox-line" style={{ paddingLeft: 24, minHeight: 66 }}>
                          <div className="col grow">
                            <span className="row" style={{ gap: 5 }}><strong className="cut">{a.email}</strong>{a.verified && <Tick size={18} />}</span>
                            <span className="faint small">
                              {a.verified ? <>Verified {shortDate(a.verified.at)}{a.verified.name && ` as ${a.verified.name}`}. <a className="link" href={`/verified/${a.verified.code}`} target="_blank" rel="noreferrer">Public page</a></>
                                : last?.status === 'pending' ? `Sent ${ago(last.createdAt)}. You get a notification when it is decided.`
                                : last?.status === 'rejected' ? `Declined ${ago(last.reviewedAt ?? last.createdAt)}.`
                                : PROVIDER_NAMES[a.provider]}
                            </span>
                            {!a.verified && last?.status === 'rejected' && last.reviewNote && <span className="small" style={{ marginTop: 6 }}>“{last.reviewNote}”</span>}
                          </div>
                          {a.verified ? null : last?.status === 'pending' ? (
                            <><Tag tone="warn" icon={<ClockIcon size={15} weight="bold" />}>Waiting</Tag><Button size="s" kind="quiet" onClick={() => void cancel(last)}>Take back</Button></>
                          ) : rules.enabled ? (
                            <Button size="s" onClick={() => setAsking(a)}>{last?.status === 'rejected' ? 'Ask again' : 'Request tick'}</Button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            {!rules.enabled && <p className="dim" style={{ marginTop: 14 }}>New requests are closed at the moment.</p>}
          </Section>
          <Section title="Where people see it" intro="Mail programs outside this app don’t show our tick. The badge in your signature works everywhere.">
            <div className="tick-example">
              <span className="faint small">In this app</span>
              <div className="tick-row">
                <strong className="row" style={{ gap: 5 }}>{example?.verified?.name || example?.displayName || me.name}<Tick size={18} /></strong>
                <span className="faint cut">{example?.email ?? me.email}</span>
              </div>
              <span className="faint small">Everywhere else, under your signature</span>
              <div className="tick-row tick-paper"><Tick size={18} /><span>Verified address: <u>{example?.email ?? me.email}</u></span></div>
              <p className="dim small">The badge opens a page on this site that names the real address, so a copied badge gives itself away. You can switch it on in <Link className="link" to="/settings/mailboxes">your mailbox settings</Link> once the address is verified.</p>
            </div>
          </Section>
        </div>
      </div>
      <Modal open={asking !== null} onClose={() => setAsking(null)} title="Request the blue tick" width={560}>
        {asking && <Request key={asking.id} account={asking} done={() => setAsking(null)} />}
      </Modal>
    </Panel>
  )
}

const DOCUMENTS = 'image/jpeg,image/png,image/webp,image/heic,application/pdf'

function Request({ account, done }: { account: Account; done: () => void }) {
  const me = useMe()
  const rules = useSite((s) => s.verification)
  const [files, setFiles] = useState<File[]>([])
  const form = useForm({ fullName: account.displayName || me.name, category: '', website: '', reason: '' })
  const add = async () => {
    const chosen = await pickFiles({ accept: DOCUMENTS, multiple: true })
    const large = chosen.find((f) => f.size > 10 * 1024 * 1024)
    form.setProblem(large ? `${large.name} is larger than 10 MB. Attach a smaller version.` : files.length + chosen.length > 5 ? 'You can attach up to 5 files.' : '')
    setFiles([...files, ...chosen.filter((f) => f.size <= 10 * 1024 * 1024)].slice(0, 5))
  }
  return (
    <form
      className="form" ref={form.ref}
      onSubmit={form.submit(async (v) => {
        const website = v.website.trim()
        await api.post('/verification', formOf({ ...v, website: website && !/^https?:\/\//i.test(website) ? `https://${website}` : website, accountId: String(account.id), documents: files }))
        void reload()
        toast(`Your request for ${account.email} is sent.`, { tone: 'good' })
        done()
      })}
    >
      <p className="dim">For {account.email}. {rules.instructions}</p>
      <FormProblem>{form.problem || form.errorOf('documents')}</FormProblem>
      <TextField label="Name to show with the tick" maxLength={160} {...form.field('fullName')} hint="A person, a company or an organization." />
      {rules.categories.length > 0 && <SelectField label="This address belongs to" options={[{ value: '', label: 'Choose', disabled: true }, ...rules.categories]} {...form.field('category')} />}
      <AreaField label="Who runs this address?" rows={3} maxLength={4000} {...form.field('reason')} />
      <TextField label="Website or profile that shows the address" inputMode="url" placeholder="https://" spellCheck={false} {...form.field('website')} />
      <div className="field">
        <span className="label">Proof{!rules.requireDocument && <span className="faint">, if you have some</span>}</span>
        {files.length > 0 && (
          <ul className="proofs">
            {files.map((f, i) => <li key={`${f.name}${i}`}>{f.type === 'application/pdf' ? <FilePdfIcon size={19} /> : <ImageIcon size={19} />}<span className="cut grow">{f.name}</span><span className="faint small num">{size(f.size)}</span><IconButton size="s" label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((x) => x !== f))}><XIcon size={16} /></IconButton></li>)}
          </ul>
        )}
        {files.length < 5 && <div><Button size="s" icon={<PaperclipIcon size={17} />} onClick={() => void add()}>Attach files</Button></div>}
        <span className="hint">Pictures or PDFs, up to 5. Only administrators can open them, and they are deleted 30 days after the decision at the latest.</span>
      </div>
      <Button type="submit" kind="main" busy={form.busy} style={{ alignSelf: 'flex-end' }}>Send request</Button>
    </form>
  )
}
