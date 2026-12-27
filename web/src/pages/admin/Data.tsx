import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { ArrowSquareOutIcon, CheckIcon, DotsThreeVerticalIcon, DownloadSimpleIcon, FileCsvIcon, FileCodeIcon, FileZipIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react'
import type { DataColumn, DataField, DatasetInfo } from '@shared/types'
import { intoAddress } from '@/lib/address'
import { reloadAdmin, useLabel, useList } from '@/lib/admin'
import { api } from '@/lib/api'
import { download } from '@/lib/files'
import { ago, count, dateTime, size } from '@/lib/format'
import { usePhone } from '@/lib/hooks'
import { useTitle } from '@/lib/site'
import { AreaField, Bones, Button, confirmAction, Empty, FormProblem, IconButton, Modal, openMenu, Problem, SmallSelect, TextField, toast, useForm, type MenuEntry } from '@/ui'
import { PROVIDER_NAMES } from '@/pages/settings/Mailboxes'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'
import { ACTIONS } from './events'
import { ALL, Pager, PersonField, Tools, type Person } from './parts'

type Row = { id: number | string } & Record<string, unknown>

/** Every table of the site in one place: look through it, change it, take it with you. */
export default function Data() {
  const label = useLabel('data')
  useTitle(label)
  useScene()
  const phone = usePhone()
  const { table } = useParams()
  const navigate = useNavigate()
  const { data, error, refetch } = useQuery({ queryKey: ['admin', 'data'], queryFn: () => api.get<DatasetInfo[]>('/admin/data') })
  const info = data?.find((d) => d.key === (table ?? data[0]?.key))
  if (data && !info) return <Navigate to="/admin/data" replace />
  return (
    <Panel>
      <PanelHead title={label}>
        <Button icon={<FileZipIcon size={18} />} onClick={() => { download('/api/admin/data/export.zip'); toast('Your export is being prepared. It has every table as CSV and JSON.') }}>{phone ? 'Export' : 'Export everything'}</Button>
      </PanelHead>
      {error ? <Problem error={error} retry={() => void refetch()} /> : !data || !info ? <div className="panel-body"><Bones rows={8} height={30} /></div> : (
        <div className="tables">
          {phone ? (
            <div style={{ padding: '0 16px 10px' }}><SmallSelect label="Table" style={{ width: '100%' }} value={info.key} onChange={(key) => void navigate(`/admin/data/${key}`)} options={data.map((d) => ({ value: d.key, label: `${d.label} (${count(d.count)})` }))} /></div>
          ) : (
            <nav className="tables-nav scroll" aria-label="Tables">
              {data.map((d) => <Link key={d.key} to={`/admin/data/${d.key}`} className="side-item" data-on={d.key === info.key} aria-current={d.key === info.key ? 'page' : undefined}><span className="grow cut">{d.label}</span><span className="faint small num">{count(d.count)}</span></Link>)}
            </nav>
          )}
          <Records key={info.key} info={info} />
        </div>
      )}
    </Panel>
  )
}

/** The database keeps short codes. People get the words the rest of the app uses. */
const WORDS: Record<string, Record<string, string>> = {
  role: { user: 'User', admin: 'Administrator' },
  status: { active: 'Active', pending: 'Waiting', suspended: 'Suspended', ok: 'Working', auth_error: 'Sign-in failed', error: 'Not reachable', approved: 'Approved', rejected: 'Declined', canceled: 'Taken back' },
  provider: PROVIDER_NAMES,
  action: ACTIONS,
}

function Cell({ column, value }: { column: DataColumn; value: unknown }) {
  if (column.kind === 'bool') return value ? <CheckIcon size={17} weight="bold" aria-label="Yes" /> : <span className="faint">No</span>
  if (value === null || value === undefined || value === '') return <span className="faint">None</span>
  if (column.kind === 'date') return <time title={dateTime(String(value))}>{ago(String(value))}</time>
  if (column.kind === 'size') return size(Number(value))
  if (column.kind === 'number') return count(Number(value))
  const text = WORDS[column.key]?.[String(value)] ?? String(value)
  return <span className="cut" style={{ display: 'block' }} title={text}>{text}</span>
}

/** Some records have a page of their own that does more with them than a table can. */
const pageOf = (info: DatasetInfo, row: Row): string | null =>
  info.key === 'users' ? `/admin/users/${row.id}` : info.key === 'mailboxes' ? `/admin/accounts?q=${intoAddress(String(row.email))}` : info.key === 'verification' ? `/admin/verification?request=${row.id}&status=all` : null

function Records({ info }: { info: DatasetInfo }) {
  const list = useList<Row>(`/admin/data/${info.key}`)
  const navigate = useNavigate()
  const [open, setOpen] = useState<Row | 'new' | null>(null)
  const { data, error, refetch } = list
  const nameOf = (row: Row) => String(row.name || row.title || row.email || row.mailbox || row.from || row.user || row.id)
  const remove = async (row: Row) => {
    if (!(await confirmAction({ title: `Delete ${nameOf(row)}?`, body: `${info.deleteNote} This can’t be undone.`, action: 'Delete', danger: true, run: () => api.delete(`/admin/data/${info.key}/${row.id}`) }))) return
    void reloadAdmin()
    toast('Deleted.')
  }
  const menu = (row: Row): MenuEntry[] => {
    const page = pageOf(info, row)
    return [
      page && { label: 'Open', icon: <ArrowSquareOutIcon size={18} />, to: page },
      info.edit && { label: 'Edit', icon: <PencilSimpleIcon size={18} />, onSelect: () => setOpen(row) },
      info.canDelete && (page || info.edit) && 'line',
      info.canDelete && { label: 'Delete', icon: <TrashIcon size={18} />, danger: true, onSelect: () => void remove(row) },
    ]
  }
  const save = (format: 'csv' | 'json') => download(`/api/admin/data/${info.key}/export?format=${format}`)
  const usable = Boolean(info.edit || info.canDelete)
  return (
    <div className="records">
      <p className="dim records-about">{info.description}.</p>
      <Tools list={list} placeholder={`Search ${info.label.toLowerCase()}`}>
        <div className="row end">
          <Button size="s" kind="quiet" icon={<DownloadSimpleIcon size={17} />} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, [{ label: 'For Excel or Sheets (CSV)', icon: <FileCsvIcon size={18} />, onSelect: () => save('csv') }, { label: 'For other programs (JSON)', icon: <FileCodeIcon size={18} />, onSelect: () => save('json') }], { align: 'end', label: 'Export' })}>Export</Button>
          {info.add && <Button size="s" kind="main" icon={<PlusIcon size={16} weight="bold" />} onClick={() => setOpen('new')}>Add</Button>}
          {!info.add && info.page && info.key !== 'activity' && <Button size="s" onClick={() => void navigate(info.page!)}>{info.key === 'users' || info.key === 'mailboxes' ? 'Add and edit' : 'Open page'}</Button>}
        </div>
      </Tools>
      <div className="scroll table-wrap grow" aria-busy={list.isPlaceholderData}>
        {error ? <Problem error={error} retry={() => void refetch()} /> : !data ? <div className="panel-body"><Bones rows={8} height={28} /></div> : !data.items.length ? (
          <Empty title={list.q ? 'Nothing matches' : 'Nothing here yet'} action={list.q ? <Button onClick={list.clear}>Show all</Button> : undefined} />
        ) : (
          <table className="table admin-table records-table">
            <thead><tr>{info.columns.map((c) => <th key={c.key} className={c.kind === 'number' || c.kind === 'size' ? 'right' : undefined}>{c.label}</th>)}{usable && <th><span className="sr">Actions</span></th>}</tr></thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={row.id} onContextMenu={(e) => { if (!usable) return; e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }, menu(row)) }} onClick={(e) => { const page = pageOf(info, row); if (page && !(e.target as Element).closest('a,button')) void navigate(page) }} data-open={pageOf(info, row) ? '' : undefined}>
                  {info.columns.map((c) => <td key={c.key} className={c.kind === 'number' || c.kind === 'size' ? 'right num' : c.kind === 'date' ? 'dim nowrap' : undefined}><Cell column={c} value={row[c.key]} /></td>)}
                  {usable && <td className="right"><IconButton size="s" label={`Actions for ${nameOf(row)}`} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, menu(row), { align: 'end' })}><DotsThreeVerticalIcon size={18} weight="bold" /></IconButton></td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <Pager list={list} />
      <Modal open={open !== null} onClose={() => setOpen(null)} title={open === 'new' ? `Add to ${info.label.toLowerCase()}` : open ? `Edit ${nameOf(open)}` : ''} width={480}>
        {open && <EditRecord info={info} row={open === 'new' ? null : open} close={() => setOpen(null)} />}
      </Modal>
    </div>
  )
}

function EditRecord({ info, row, close }: { info: DatasetInfo; row: Row | null; close: () => void }) {
  const fields = (row ? info.edit : info.add) ?? []
  const [person, setPerson] = useState<Person | typeof ALL | null>(null)
  const form = useForm<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, row ? String(row[f.key] ?? '') : ''])))
  const field = (f: DataField) => {
    if (f.type === 'user' || f.type === 'audience') return <PersonField key={f.key} label={f.label} value={person} everyone={f.type === 'audience'} onChange={setPerson} error={form.errorOf(f.key)} />
    const props = { label: f.required ? f.label : <>{f.label} <span className="faint">(optional)</span></>, ...form.field(f.key) }
    return f.type === 'textarea' ? <AreaField key={f.key} rows={3} {...props} /> : <TextField key={f.key} type={f.type === 'email' ? 'email' : 'text'} autoComplete="off" {...props} />
  }
  return (
    <form
      className="form" ref={form.ref}
      onSubmit={form.submit(async (v) => {
        const who = fields.find((f) => f.type === 'user' || f.type === 'audience')
        if (who && !person) return form.setProblem('Pick who it belongs to.')
        const values = who ? { ...v, [who.key]: person === ALL ? ALL : person!.id } : v
        await (row ? api.put(`/admin/data/${info.key}/${row.id}`, values) : api.post(`/admin/data/${info.key}`, values))
        void reloadAdmin()
        toast(row ? 'Saved.' : info.key === 'notifications' ? person === ALL ? 'Everyone has the notice now.' : 'The notice is sent.' : 'Added.', { tone: 'good' })
        close()
      })}
    >
      <FormProblem>{form.problem}</FormProblem>
      {fields.map(field)}
      <Button type="submit" kind="main" busy={form.busy} style={{ alignSelf: 'flex-end' }}>{row ? 'Save' : info.key === 'notifications' ? 'Send' : 'Add'}</Button>
    </form>
  )
}
