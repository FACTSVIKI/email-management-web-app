import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { CodeIcon, CopyIcon, DotsThreeVerticalIcon, DownloadSimpleIcon, EnvelopeSimpleIcon, EyeIcon, MagnifyingGlassIcon, PencilSimpleIcon, PlusIcon, SquaresFourIcon, TrashIcon, UploadSimpleIcon } from '@phosphor-icons/react'
import type { Template, TemplateSummary } from '@shared/types'
import { fromAddress } from '@/lib/address'
import { api } from '@/lib/api'
import { write } from '@/lib/compose'
import { downloadBlob } from '@/lib/files'
import { ago } from '@/lib/format'
import { usePhone } from '@/lib/hooks'
import { queries } from '@/lib/query'
import { useTitle } from '@/lib/site'
import { MINE, reloadTemplates, templateQuery, useTemplates } from '@/lib/templates'
import { Button, confirmAction, Empty, IconButton, Loading, openMenu, Problem, toast, toastError, type MenuEntry } from '@/ui'
import { TemplateThumb } from '@/parts/TemplateThumb'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'
import { ImportTemplate } from './ImportTemplate'
import { showTemplate } from './TemplatePreview'

export default function Templates() {
  const phone = usePhone()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { data, error, refetch } = useTemplates()
  const [q, setQ] = useState('')
  const [importing, setImporting] = useState(false)
  const show = params.get('show') ?? 'all'
  const category = fromAddress(params.get('category'))
  const title = category || { mine: 'Your templates', ready: 'Ready-made templates' }[show] || 'Templates'
  useTitle(title)
  useScene()

  const whole = (t: TemplateSummary) => queries.fetchQuery(templateQuery(t))
  const open = async (t: TemplateSummary) => {
    try {
      const full = await whole(t)
      showTemplate(full, (close) => (
        <>
          <Button kind="quiet" onClick={() => { close(); void (t.owner === 'me' ? navigate(`/templates/${t.id}`) : copy(t, true)) }}>{t.owner === 'me' ? 'Edit' : 'Make it your own'}</Button>
          <Button kind="main" onClick={() => { close(); use(full) }}>Use in a message</Button>
        </>
      ))
    } catch (problem) {
      toastError(problem)
    }
  }
  const use = (t: Template) => {
    write({ template: t })
    void api.post(`/templates/${t.id}/used`).catch(() => {})
  }
  const copy = async (t: TemplateSummary, edit = false) => {
    try {
      const next = await api.post<Template>(`/templates/${t.id}/duplicate`)
      void reloadTemplates()
      if (edit) void navigate(`/templates/${next.id}`)
      else toast(`${next.name} is in your templates.`, { tone: 'good', action: { label: 'Edit', run: () => void navigate(`/templates/${next.id}`) } })
    } catch (problem) {
      toastError(problem)
    }
  }
  const remove = async (t: TemplateSummary) => {
    if (!(await confirmAction({ title: `Delete ${t.name}?`, body: 'Messages you sent with it are not affected.', action: 'Delete template', danger: true, run: () => api.delete(`/templates/${t.id}`) }))) return
    void reloadTemplates()
    toast(`${t.name} is deleted.`)
  }
  const menu = (t: TemplateSummary): MenuEntry[] => [
    { label: 'Use in a message', icon: <EnvelopeSimpleIcon size={18} />, onSelect: () => void whole(t).then(use, toastError) },
    { label: 'Look at it', icon: <EyeIcon size={18} />, onSelect: () => void open(t) },
    t.owner === 'me' && { label: 'Edit', icon: <PencilSimpleIcon size={18} />, onSelect: () => void navigate(`/templates/${t.id}`) },
    'line',
    { label: t.owner === 'me' ? 'Duplicate' : 'Copy to your templates', icon: <CopyIcon size={18} />, onSelect: () => void copy(t) },
    { label: 'Download as HTML', icon: <DownloadSimpleIcon size={18} />, onSelect: () => void whole(t).then((full) => downloadBlob(new Blob([full.html], { type: 'text/html' }), `${t.name}.html`), toastError) },
    ...(t.owner === 'me' ? ['line' as const, { label: 'Delete', icon: <TrashIcon size={18} />, danger: true, onSelect: () => void remove(t) }] : []),
  ]
  const ways = [
    { label: 'Build it from blocks', hint: 'Click and write, no code needed', Mark: SquaresFourIcon, run: () => void navigate('/templates/new?kind=blocks') },
    { label: 'Write your own HTML', hint: 'Code on the left, live preview on the right', Mark: CodeIcon, run: () => void navigate('/templates/new?kind=html') },
    { label: 'Import one', hint: 'A file, a web address or pasted HTML', Mark: UploadSimpleIcon, run: () => setImporting(true) },
  ]
  const make = (e: { currentTarget: HTMLElement }) => openMenu(e.currentTarget, ways.map(({ label, Mark, run }) => ({ label, icon: <Mark size={18} />, onSelect: run })), { align: 'end', label: 'New template' })

  const words = q.trim().toLowerCase()
  const fits = (t: TemplateSummary) => (!category || t.category === category) && (show === 'all' || (show === 'mine') === (t.owner === 'me')) && (!words || `${t.name} ${t.subject} ${t.category}`.toLowerCase().includes(words))
  const mine = data?.filter((t) => t.owner === 'me' && fits(t)) ?? []
  const ready = data?.filter((t) => t.owner === 'library' && fits(t)) ?? []
  const grid = (list: TemplateSummary[]) => (
    <div className="thumbs">
      {list.map((t) => (
        <div key={t.id} className="thumb-card template-card" onContextMenu={(e) => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }, menu(t), { label: t.name }) }}>
          <button type="button" aria-label={`Look at ${t.name}`} onClick={() => void open(t)}><TemplateThumb template={t} /></button>
          <div className="row">
            <div className="col grow">
              <span className="cut">{t.name}</span>
              <span className="small faint cut" style={{ fontWeight: 400 }}>{t.owner === 'me' ? `Edited ${ago(t.updatedAt)}` : t.category || 'Ready-made'}</span>
            </div>
            <IconButton size="s" label={`More for ${t.name}`} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, menu(t), { align: 'end', label: t.name })}><DotsThreeVerticalIcon size={18} weight="bold" /></IconButton>
          </div>
        </div>
      ))}
    </div>
  )
  return (
    <Panel>
      <PanelHead title={title}>
        {!phone && <Button kind="quiet" icon={<UploadSimpleIcon size={18} />} onClick={() => setImporting(true)}>Import</Button>}
        <Button kind="main" icon={<PlusIcon size={18} weight="bold" />} aria-haspopup="menu" onClick={make}>{phone ? 'New' : 'New template'}</Button>
      </PanelHead>
      <div className="files-tools">
        <div className="with-icon grow">
          <MagnifyingGlassIcon size={18} />
          <input className="input" data-search placeholder="Search templates" aria-label="Search templates" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <div className="scroll">
        <div className="panel-body template-page">
          {error ? <Problem error={error} retry={() => void refetch()} /> : !data ? <Loading /> : (
            <>
              {show !== 'ready' && (mine.length > 0 || (!words && !category)) && (
                <section>
                  {show === 'all' && <h2>Yours</h2>}
                  {mine.length ? grid(mine) : (
                    <div className="ways">{ways.map(({ label, hint, Mark, run }) => <button key={label} type="button" onClick={run}><Mark size={26} /><strong>{label}</strong><span className="small dim">{hint}</span></button>)}</div>
                  )}
                </section>
              )}
              {show !== 'mine' && ready.length > 0 && <section>{show === 'all' && <h2>Ready-made</h2>}{grid(ready)}</section>}
              {!mine.length && !ready.length && (words || category || show === 'ready') && <Empty title="No template matches" action={<Button onClick={() => { setQ(''); setParams({}) }}>Show all</Button>} />}
            </>
          )}
        </div>
      </div>
      <ImportTemplate open={importing} close={() => setImporting(false)} scope={MINE} />
    </Panel>
  )
}
