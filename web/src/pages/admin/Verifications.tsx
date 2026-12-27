import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { Link, useSearchParams } from 'react-router'
import { ArrowLeftIcon, ArrowSquareOutIcon, DotsThreeVerticalIcon, FilePdfIcon, ImageIcon, MagnifyingGlassIcon, SealCheckIcon, SealQuestionIcon, TrashIcon } from '@phosphor-icons/react'
import type { AdminAccount, AdminVerification, Paged, VerificationStatus } from '@shared/types'
import { reloadAdmin, useLabel, useList } from '@/lib/admin'
import { api } from '@/lib/api'
import { ago, dateTime, size } from '@/lib/format'
import { useDebounced, useMedia } from '@/lib/hooks'
import { useTitle } from '@/lib/site'
import { AreaField, Bones, Button, confirmAction, Empty, FormProblem, IconButton, Modal, openMenu, Problem, Segments, Tag, TextField, Tick, toast, useForm } from '@/ui'
import { openViewer } from '@/parts/Viewer'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'
import { AccountDialogs, openJob } from './accountActions'
import { Pager } from './parts'

const NAMES: Record<VerificationStatus, { label: string; tone?: 'good' | 'warn' | 'bad' }> = {
  pending: { label: 'Waiting', tone: 'warn' }, approved: { label: 'Approved', tone: 'good' }, rejected: { label: 'Declined', tone: 'bad' }, canceled: { label: 'Taken back' },
}

export default function Verifications() {
  const label = useLabel('verification')
  useTitle(label)
  useScene()
  const wide = useMedia('(min-width: 1000px)')
  const list = useList<AdminVerification>('/admin/verifications', ['status'])
  const [params] = useSearchParams()
  const [giving, setGiving] = useState(false)
  const { data, error, refetch } = list
  const chosen = Number(params.get('request')) || (wide ? data?.items[0]?.id : 0) || 0
  const choose = (id: number | '') => list.set({ request: id, page: list.page > 1 ? list.page : '' })
  const items = (
    <div className="requests">
      <div className="files-tools admin-tools">
        <div className="with-icon grow"><MagnifyingGlassIcon size={18} /><input className="input" data-search placeholder="Search requests" aria-label="Search requests" value={list.typed} onChange={(e) => list.setTyped(e.target.value)} /></div>
      </div>
      <div style={{ padding: '0 18px 12px 22px' }}>
        <Segments label="Which requests" value={(list.values.status || 'pending') as VerificationStatus | 'all'} onChange={(status) => list.set({ status: status === 'pending' ? '' : status, request: '' })} options={[{ value: 'pending', label: 'Waiting' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Declined' }, { value: 'all', label: 'All' }]} />
      </div>
      <div className="scroll grow">
        {error ? <Problem error={error} retry={() => void refetch()} /> : !data ? <div className="panel-body"><Bones rows={6} height={44} /></div> : !data.items.length ? (
          <Empty icon={<SealCheckIcon size={36} />} title={list.q ? 'No request matches' : list.values.status ? 'Nothing here' : 'Nobody is waiting'}>{!list.q && !list.values.status && 'New requests for the blue tick show up here, and you get a notification.'}</Empty>
        ) : data.items.map((r) => (
          <button key={r.id} type="button" className="request" aria-current={r.id === chosen} onClick={() => choose(r.id)}>
            <span className="row"><strong className="cut grow">{r.fullName}</strong><span className="faint small">{ago(r.createdAt)}</span></span>
            <span className="row"><span className="dim small cut grow">{r.accountEmail}</span>{r.status !== 'pending' && <Tag tone={NAMES[r.status].tone}>{NAMES[r.status].label}</Tag>}</span>
          </button>
        ))}
      </div>
      <Pager list={list} />
    </div>
  )
  return (
    <Panel>
      <PanelHead title={label} lead={!wide && chosen ? <IconButton label="Back to the list" onClick={() => choose('')}><ArrowLeftIcon size={21} /></IconButton> : undefined}>
        <Button icon={<SealCheckIcon size={18} />} onClick={() => setGiving(true)}>{wide ? 'Give a tick directly' : 'Give a tick'}</Button>
      </PanelHead>
      <div className="review" data-wide={wide}>
        {(wide || !chosen) && items}
        {(wide || chosen > 0) && <div className="scroll review-main">{chosen ? <Review key={chosen} id={chosen} gone={() => choose('')} /> : data && <Empty icon={<SealQuestionIcon size={36} />} title="Pick a request" />}</div>}
      </div>
      <Modal open={giving} onClose={() => setGiving(false)} title="Give the blue tick" width={520}><PickMailbox close={() => setGiving(false)} /></Modal>
      <AccountDialogs />
    </Panel>
  )
}

function Review({ id, gone }: { id: number; gone: () => void }) {
  const { data: r, error, refetch } = useQuery({ queryKey: ['admin', 'verification', id], queryFn: () => api.get<AdminVerification>(`/admin/verifications/${id}`) })
  const [answer, setAnswer] = useState<'approve' | 'decline'>('approve')
  if (error) return <Problem error={error} retry={() => void refetch()} />
  if (!r) return <div className="panel-body"><Bones rows={6} height={28} /></div>
  const files = r.documents.map((d, i) => ({ key: `${r.id}-${i}`, name: d.name, mime: d.mime, size: d.size, url: `/api/admin/verifications/${r.id}/documents/${i}`, download: `/api/admin/verifications/${r.id}/documents/${i}?download=1` }))
  const remove = async () => {
    if (!(await confirmAction({ title: 'Delete this request?', body: 'Its documents are deleted as well. A blue tick that was already given stays.', action: 'Delete request', danger: true, run: () => api.delete(`/admin/verifications/${r.id}`) }))) return
    gone()
    void reloadAdmin(r.id)
  }
  return (
    <motion.div className="panel-body review-page" initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}>
      <header className="row" style={{ alignItems: 'flex-start' }}>
        <div className="col grow">
          <h2 className="row" style={{ gap: 6 }}><span className="cut">{r.fullName}</span>{r.accountVerified && <Tick size={22} />}</h2>
          <span className="dim" style={{ overflowWrap: 'anywhere' }}>{r.accountEmail}</span>
        </div>
        <Tag tone={NAMES[r.status].tone}>{NAMES[r.status].label}</Tag>
        <IconButton size="s" label="Actions" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, [{ label: 'Delete request', icon: <TrashIcon size={18} />, danger: true, onSelect: () => void remove() }], { align: 'end' })}><DotsThreeVerticalIcon size={19} weight="bold" /></IconButton>
      </header>
      <dl className="facts">
        <div><dt>Asked by</dt><dd><Link className="link" to={`/admin/users/${r.user.id}`}>{r.user.name}</Link>, {ago(r.createdAt)}</dd></div>
        {r.category && <div><dt>Belongs to</dt><dd>{r.category}</dd></div>}
        {r.website && <div><dt>Website</dt><dd><a className="link" style={{ overflowWrap: 'anywhere' }} href={r.website} target="_blank" rel="noreferrer noopener">{r.website.replace(/^https?:\/\//, '')} <ArrowSquareOutIcon size={14} style={{ display: 'inline', verticalAlign: '-2px' }} /></a></dd></div>}
      </dl>
      <div><p className="label">Who runs this address</p><p className="dim prose" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginTop: 4 }}>{r.reason}</p></div>
      <div>
        <p className="label" style={{ marginBottom: 8 }}>Proof</p>
        {files.length ? (
          <div className="documents">
            {files.map((f, i) => (
              <button key={f.key} type="button" onClick={() => openViewer(files, i)}>
                <span className="proof-thumb">{/^image\/(jpeg|png|webp)/.test(f.mime) ? <img src={f.url} alt="" loading="lazy" /> : f.mime === 'application/pdf' ? <FilePdfIcon size={34} /> : <ImageIcon size={34} />}</span>
                <span className="cut small">{f.name}</span><span className="faint small">{size(f.size)}</span>
              </button>
            ))}
          </div>
        ) : <p className="dim">{r.status === 'pending' ? 'They attached nothing.' : 'None, or already deleted. Documents are kept for 30 days after the answer.'}</p>}
      </div>
      {r.status === 'pending' ? (
        <div className="answer">
          <div><Segments label="Your answer" value={answer} onChange={setAnswer} options={[{ value: 'approve', label: 'Approve' }, { value: 'decline', label: 'Decline' }]} /></div>
          <AnimatePresence mode="wait" initial={false}><Answer key={answer} kind={answer} request={r} /></AnimatePresence>
        </div>
      ) : r.reviewedAt && (
        <div><p className="label">{r.status === 'approved' ? 'Approved' : 'Declined'} {dateTime(r.reviewedAt)}{r.reviewer && ` by ${r.reviewer}`}</p>{r.reviewNote && <p className="dim prose" style={{ marginTop: 4 }}>“{r.reviewNote}”</p>}</div>
      )}
    </motion.div>
  )
}

function Answer({ kind, request }: { kind: 'approve' | 'decline'; request: AdminVerification }) {
  const form = useForm({ name: request.fullName, note: '' })
  return (
    <motion.form
      className="form" ref={form.ref} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}
      onSubmit={form.submit(async (v) => {
        await api.post(`/admin/verifications/${request.id}/${kind}`, kind === 'approve' ? v : { note: v.note })
        void reloadAdmin()
        toast(kind === 'approve' ? `${request.accountEmail} has the blue tick.` : 'Declined. They can see your reason and ask again.', { tone: 'good' })
      })}
    >
      <FormProblem>{form.problem}</FormProblem>
      {kind === 'approve' && <TextField label="Name shown with the tick" maxLength={160} {...form.field('name')} hint="This is what other people see. Correct it if it isn’t exact." />}
      <AreaField label={kind === 'approve' ? 'Message to them' : 'What is missing?'} rows={2} maxLength={1000} placeholder={kind === 'approve' ? 'Optional' : 'They see this text and can ask again.'} {...form.field('note')} />
      <Button type="submit" kind={kind === 'approve' ? 'main' : 'danger'} busy={form.busy} icon={kind === 'approve' ? <SealCheckIcon size={18} /> : undefined} style={{ alignSelf: 'flex-start' }}>{kind === 'approve' ? 'Approve' : 'Decline'}</Button>
    </motion.form>
  )
}

/** For addresses an administrator knows already. Nobody has to ask first. */
function PickMailbox({ close }: { close: () => void }) {
  const [text, setText] = useState('')
  const q = useDebounced(text.trim(), 200)
  const { data } = useQuery({ queryKey: ['admin', 'unverified', q], queryFn: () => api.get<Paged<AdminAccount>>('/admin/accounts', { q, verified: 'no' }) })
  return (
    <div className="form">
      <p className="dim">Pick an address you have checked yourself. No request is needed.</p>
      <div className="choose-one">
        <div className="with-icon"><MagnifyingGlassIcon size={18} /><input className="input" aria-label="Search mailboxes" placeholder="Address or owner" data-autofocus value={text} onChange={(e) => setText(e.target.value)} /></div>
        <div className="choose-list">
          {data?.items.slice(0, 6).map((a) => <button key={a.id} type="button" className="menu-item" onClick={() => { close(); openJob('grant', a) }}><span className="cut">{a.email} <span className="faint">{a.user.name}</span></span></button>)}
          {data && !data.items.length && <p className="faint small" style={{ padding: '8px 11px' }}>No address without a tick matches.</p>}
        </div>
      </div>
    </div>
  )
}
