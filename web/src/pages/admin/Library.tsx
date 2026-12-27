import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { CopyIcon, DotsThreeVerticalIcon, DownloadSimpleIcon, EyeIcon, EyeSlashIcon, LayoutIcon, ListNumbersIcon, MagnifyingGlassIcon, PencilSimpleIcon, PlusIcon, TrashIcon, UploadSimpleIcon } from '@phosphor-icons/react'
import type { Template, TemplateSummary } from '@shared/types'
import { reloadAdmin, useLabel } from '@/lib/admin'
import { api } from '@/lib/api'
import { downloadBlob } from '@/lib/files'
import { plural } from '@/lib/format'
import { usePhone } from '@/lib/hooks'
import { queries } from '@/lib/query'
import { useSite, useTitle } from '@/lib/site'
import { LIBRARY, reloadTemplates, templateQuery } from '@/lib/templates'
import { Button, confirmAction, Empty, IconButton, Loading, Modal, openMenu, Problem, SmallSelect, Tag, toast, toastError, type MenuEntry } from '@/ui'
import { Sortable } from '@/ui/Sortable'
import { TemplateThumb } from '@/parts/TemplateThumb'
import { ImportTemplate } from '@/pages/templates/ImportTemplate'
import { TemplateEditor } from '@/pages/templates/TemplateEditor'
import { showTemplate } from '@/pages/templates/TemplatePreview'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'
import { newTemplateMenu } from './newTemplate'

const key = ['admin', 'library']
const reload = () => { void reloadAdmin(); void reloadTemplates() }

/** The templates everybody finds under Ready-made. */
export default function Library() {
  const label = useLabel('templates')
  useTitle(label)
  useScene()
  const phone = usePhone()
  const navigate = useNavigate()
  const categories = useSite((s) => s.templateCategories)
  const { data, error, refetch } = useQuery({ queryKey: key, queryFn: () => api.get<TemplateSummary[]>('/admin/templates') })
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [importing, setImporting] = useState(false)
  const [ordering, setOrdering] = useState(false)
  const words = q.trim().toLowerCase()
  const shown = data?.filter((t) => (!category || t.category === category) && (!words || `${t.name} ${t.subject} ${t.category}`.toLowerCase().includes(words))) ?? []
  const all = [...new Set([...categories, ...(data ?? []).map((t) => t.category)])].filter(Boolean)

  const whole = (t: TemplateSummary) => queries.fetchQuery(templateQuery(t))
  const look = (t: TemplateSummary) => whole(t).then((full) => showTemplate(full, (close) => <Button kind="main" onClick={() => { close(); void navigate(`/admin/templates/${t.id}`) }}>Edit</Button>), toastError)
  const publish = async (t: TemplateSummary) => {
    queries.setQueryData<TemplateSummary[]>(key, (all) => all?.map((x) => (x.id === t.id ? { ...x, published: !t.published } : x)))
    try {
      await api.patch(`/admin/templates/${t.id}`, { published: !t.published })
      toast(t.published ? `${t.name} is hidden from users.` : `${t.name} is there for everybody.`, { tone: 'good' })
    } catch (problem) {
      toastError(problem)
    }
    reload()
  }
  const copy = async (t: TemplateSummary) => {
    try {
      const next = await api.post<Template>(`/admin/templates/${t.id}/copy`)
      reload()
      toast(`${next.name} is added.`, { tone: 'good', action: { label: 'Edit', run: () => void navigate(`/admin/templates/${next.id}`) } })
    } catch (problem) {
      toastError(problem)
    }
  }
  const remove = async (t: TemplateSummary) => {
    if (!(await confirmAction({ title: `Delete ${t.name}?`, body: 'Users can’t pick it any more. Copies they made for themselves stay.', action: 'Delete template', danger: true, run: () => api.delete(`/admin/templates/${t.id}`) }))) return
    reload()
    toast(`${t.name} is deleted.`)
  }
  const order = (next: TemplateSummary[]) => {
    queries.setQueryData(key, next)
    void api.post('/admin/templates/order', { ids: next.map((t) => t.id) }).then(reloadTemplates, (e) => { toastError(e); reload() })
  }
  const menu = (t: TemplateSummary): MenuEntry[] => [
    { label: 'Edit', icon: <PencilSimpleIcon size={18} />, to: `/admin/templates/${t.id}` },
    { label: 'Look at it', icon: <EyeIcon size={18} />, onSelect: () => void look(t) },
    { label: t.published ? 'Hide from users' : 'Publish', icon: t.published ? <EyeSlashIcon size={18} /> : <EyeIcon size={18} />, onSelect: () => void publish(t) },
    { label: 'Duplicate', icon: <CopyIcon size={18} />, onSelect: () => void copy(t) },
    { label: 'Download as HTML', icon: <DownloadSimpleIcon size={18} />, onSelect: () => void whole(t).then((full) => downloadBlob(new Blob([full.html], { type: 'text/html' }), `${t.name}.html`), toastError) },
    'line',
    { label: 'Delete', icon: <TrashIcon size={18} />, danger: true, onSelect: () => void remove(t) },
  ]
  return (
    <Panel>
      <PanelHead title={label}>
        {!phone && <Button kind="quiet" icon={<ListNumbersIcon size={18} />} disabled={!data?.length} onClick={() => setOrdering(true)}>Order</Button>}
        {!phone && <Button kind="quiet" icon={<UploadSimpleIcon size={18} />} onClick={() => setImporting(true)}>Import</Button>}
        <Button kind="main" icon={<PlusIcon size={18} weight="bold" />} aria-haspopup="menu" onClick={(e) => newTemplateMenu(e.currentTarget, LIBRARY, navigate, () => setImporting(true))}>{phone ? 'New' : 'New template'}</Button>
      </PanelHead>
      <div className="files-tools admin-tools">
        <div className="with-icon grow"><MagnifyingGlassIcon size={18} /><input className="input" data-search placeholder="Search templates" aria-label="Search templates" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <SmallSelect label="Category" value={category} onChange={setCategory} options={[{ value: '', label: 'Every category' }, ...all]} />
      </div>
      <div className="scroll">
        <div className="panel-body template-page">
          {error ? <Problem error={error} retry={() => void refetch()} /> : !data ? <Loading /> : !shown.length ? (
            <Empty icon={<LayoutIcon size={36} />} title={data.length ? 'No template matches' : 'No ready-made templates'} action={data.length ? <Button onClick={() => { setQ(''); setCategory('') }}>Show all</Button> : undefined}>{!data.length && 'Build one from blocks, write HTML or import one. Every user can start from it.'}</Empty>
          ) : (
            <div className="thumbs">
              {shown.map((t) => (
                <div key={t.id} className="thumb-card template-card" data-off={!t.published} onContextMenu={(e) => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }, menu(t), { label: t.name }) }}>
                  <button type="button" aria-label={`Edit ${t.name}`} onClick={() => void navigate(`/admin/templates/${t.id}`)}><TemplateThumb template={t} /></button>
                  <div className="row">
                    <div className="col grow"><span className="cut">{t.name}</span><span className="small faint cut" style={{ fontWeight: 400 }}>{t.category || 'No category'}, used {plural(t.uses, 'time')}</span></div>
                    {!t.published && <Tag icon={<EyeSlashIcon size={14} />}>Hidden</Tag>}
                    <IconButton size="s" label={`Actions for ${t.name}`} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, menu(t), { align: 'end', label: t.name })}><DotsThreeVerticalIcon size={18} weight="bold" /></IconButton>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <ImportTemplate open={importing} close={() => setImporting(false)} scope={LIBRARY} />
      <Modal open={ordering} onClose={() => setOrdering(false)} title="Order of the templates" width={460}>
        <p className="dim" style={{ marginBottom: 12 }}>The first ones are seen first. Changes are saved as you drag.</p>
        {data && <Sortable items={data} idOf={(t) => String(t.id)} onOrder={order} label="Move">{(t, handle) => <div className="row arrange" data-off={!t.published}>{handle}<span className="grow cut">{t.name}</span><span className="faint small">{t.category}</span></div>}</Sortable>}
      </Modal>
    </Panel>
  )
}

export const LibraryEditor = () => <TemplateEditor scope={LIBRARY} />
