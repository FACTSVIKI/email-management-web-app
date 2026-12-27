import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'motion/react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeftIcon, CaretDownIcon, CodeIcon, CopyIcon, DownloadSimpleIcon, EnvelopeSimpleIcon, EyeIcon } from '@phosphor-icons/react'
import { newBlock, newDesign, readDesign } from '@shared/blocks'
import { findPlaceholders } from '@shared/placeholders'
import type { Template } from '@shared/types'
import { api, ApiError, messageOf } from '@/lib/api'
import { write } from '@/lib/compose'
import { downloadBlob } from '@/lib/files'
import { useEvent, usePhone } from '@/lib/hooks'
import { queries } from '@/lib/query'
import { useSite, useTitle } from '@/lib/site'
import { incoming, MINE, reloadTemplates, useTemplates, type TemplateScope } from '@/lib/templates'
import { askFor, Button, confirmAction, IconButton, Loading, openMenu, Problem, SwitchRow, TextField, toast } from '@/ui'
import { useUnsaved } from '@/parts/unsaved'
import { showTemplate } from './TemplatePreview'

const Builder = lazy(() => import('./Builder'))
const HtmlTemplate = lazy(() => import('./HtmlTemplate'))

/** What the two kinds of editor hand over when the template is saved or used. */
export interface Content { html: string; design: unknown }
export interface Details { name: string; category: string; subject: string; published: boolean }
export interface WorkProps {
  template: Template
  /** Reads the present state. Set by the editor on screen. */
  content: { current: () => Content }
  changed: (version: unknown) => void
  details: ReactNode
  bar: (tools: { left?: ReactNode; problem?: string }) => ReactNode
}

const blank = (kind: string | null): Template => {
  const given = kind === 'blocks' ? null : incoming.current
  incoming.current = null
  return {
    id: 0, owner: 'me', name: given?.name ?? '', category: '', subject: '', source: kind === 'html' ? 'html' : given ? 'import' : 'blocks', html: given?.html ?? '', published: true, uses: 0, updatedAt: new Date().toISOString(),
    design: kind === 'blocks' ? newDesign({ blocks: [newBlock('heading', { html: 'Your heading', size: 34, padTop: 40 }), newBlock('text', { html: 'Hello {{first_name}},<br><br>Click any text to change it. Add pictures, buttons and more from the list.' }), newBlock('button', { label: 'Button', padTop: 16, padBottom: 40 })] }) : null,
  }
}

export default function MyTemplate() {
  return <TemplateEditor scope={MINE} />
}

export function TemplateEditor({ scope }: { scope: TemplateScope }) {
  const { template: param, id: plainId } = useParams()
  const id = param ?? plainId ?? 'new'
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [open, setOpen] = useState<{ key: number; id: string; template: Template } | null>(() => (id === 'new' ? { key: 0, id, template: blank(params.get('kind') ?? 'blocks') } : null))
  const [error, setError] = useState<unknown>(null)
  const load = () => {
    setError(null)
    api.get<Template>(`${scope.load}/${id}`).then((template) => setOpen((o) => ({ key: (o?.key ?? 0) + 1, id, template })), setError)
  }
  // After the first save the address changes, but the template on screen is still the same one.
  const same = useRef('')
  const here = open !== null && (open.id === id || same.current === id)
  useEffect(() => { if (!here) load() }, [id])
  const leave = () => void ((history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate(scope.home))
  return createPortal(
    <motion.div className="full editor" role="region" aria-label="Editing a template" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
      {error ? (
        <div className="splash"><Problem error={error} retry={load} title="This template could not be opened" /><Button kind="quiet" onClick={leave}>Back</Button></div>
      ) : here ? (
        <Work
          key={open.key} scope={scope} template={open.template} isNew={open.id === 'new'} leave={leave}
          saved={(t, free) => { free.current = true; same.current = String(t.id); void navigate(`${scope.home}/${t.id}`, { replace: true }); setTimeout(() => { free.current = false }) }}
        />
      ) : (
        <Loading />
      )}
    </motion.div>,
    document.body,
  )
}

function Work({ template: start, scope, isNew, leave, saved }: { template: Template; scope: TemplateScope; isNew: boolean; leave: () => void; saved: (template: Template, free: { current: boolean }) => void }) {
  const phone = usePhone()
  const [template, setTemplate] = useState(start)
  const [round, setRound] = useState(0)
  const [details, setDetails] = useState<Details>({ name: start.name, category: start.category, subject: start.subject, published: start.published })
  const id = useRef(isNew ? 0 : start.id)
  const content = useRef<() => Content>(() => ({ html: template.html, design: template.design }))
  const [version, setVersion] = useState<unknown>(null)
  const first = useRef<unknown>(undefined)
  const [stored, setStored] = useState<{ version: unknown; details: Details } | null>(isNew ? null : { version: null, details })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const untouched = isNew && version === null && details.name === start.name && !details.subject && start.source !== 'import'
  const dirty = !untouched && (!stored || stored.version !== version || JSON.stringify(stored.details) !== JSON.stringify(details))
  const free = useUnsaved(dirty, details.name || 'this template')
  useTitle(details.name || 'New template')

  const body = (name: string) => {
    const { html, design } = content.current()
    return { name, category: details.category, subject: details.subject, source: template.source, html: template.source === 'blocks' ? '' : html, design: template.source === 'blocks' ? design : null, ...(scope.kind === 'library' ? { published: details.published } : {}) }
  }
  const save = useEvent(async (): Promise<Template | null> => {
    if (busy) return null
    let name = details.name.trim()
    if (!name) {
      name = (await askFor({ title: 'Name this template', action: 'Save', input: { label: 'Name', value: '', placeholder: 'Monthly newsletter' } }))?.trim() ?? ''
      if (!name) return null
      setDetails((d) => ({ ...d, name }))
    }
    setBusy(true)
    setProblem('')
    try {
      const at = version
      const next = id.current ? await api.put<Template>(`${scope.save}/${id.current}`, body(name)) : await api.post<Template>(scope.save, body(name))
      setStored({ version: at, details: { ...details, name } })
      const fresh = !id.current
      id.current = next.id
      if (fresh) saved(next, free)
      void reload(scope)
      return next
    } catch (error) {
      setProblem(error instanceof ApiError ? (Object.values(error.fields ?? {})[0] ?? error.message) : messageOf(error))
      return null
    } finally {
      setBusy(false)
    }
  })
  const use = async () => {
    const ready = dirty || !id.current ? await save() : { ...template, ...details, id: id.current, html: content.current().html }
    if (!ready) return
    free.current = true
    leave()
    write({ template: ready })
  }
  const copy = () =>
    askFor({
      title: 'Save a copy', action: 'Save', input: { label: 'Name', value: `${details.name || 'Template'} (copy)`, select: 'name' },
      run: async (name) => {
        await api.post<Template>(scope.save, body(name.trim() || 'Template'))
        void reload(scope)
        toast(`${name} is saved.`, { tone: 'good' })
      },
    })
  const asHtml = async () => {
    if (!(await confirmAction({ title: 'Continue in HTML?', body: 'You get the full HTML of this template to change by hand. It can’t be turned back into blocks once it is saved.', action: 'Continue in HTML' }))) return
    setTemplate({ ...template, source: 'html', html: content.current().html, design: null })
    setVersion({})
    setRound((r) => r + 1)
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void save()
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  const bar = ({ left, problem: other }: { left?: ReactNode; problem?: string }) => (
    <header className="editor-head">
      <IconButton label="Back" onClick={leave}><ArrowLeftIcon size={21} /></IconButton>
      <div className="col grow">
        <input className="title-input" aria-label="Name of the template" placeholder="Name this template" value={details.name} maxLength={160} onChange={(e) => setDetails({ ...details, name: e.target.value })} />
        <span className="small cut" role="status" style={{ color: problem || other ? 'var(--bad)' : 'var(--ink-3)' }}>{problem || other || (busy ? 'Saving…' : dirty ? 'Not saved yet' : untouched ? 'New template' : 'All changes saved')}</span>
      </div>
      {left}
      {!phone && scope.kind !== 'person' && <Button kind="quiet" icon={<EnvelopeSimpleIcon size={18} />} onClick={() => void use()} disabled={busy}>Use it</Button>}
      <div className="split-btn">
        <Button kind="main" busy={busy} disabled={!dirty && !untouched} onClick={() => void save()}>Save</Button>
        <button
          type="button" className="btn" data-kind="main" aria-label="More" aria-haspopup="menu" disabled={busy}
          onClick={(e) => openMenu(e.currentTarget, [
            { label: 'Preview', icon: <EyeIcon size={18} />, onSelect: () => showTemplate({ ...template, ...details, id: id.current, html: content.current().html }) },
            scope.kind !== 'person' && { label: 'Use in a message', icon: <EnvelopeSimpleIcon size={18} />, onSelect: () => void use() },
            'line',
            { label: 'Save a copy', icon: <CopyIcon size={18} />, onSelect: () => void copy() },
            { label: 'Download as HTML', icon: <DownloadSimpleIcon size={18} />, onSelect: () => downloadBlob(new Blob([content.current().html], { type: 'text/html' }), `${details.name || 'template'}.html`) },
            template.source === 'blocks' && { label: 'Continue in HTML', icon: <CodeIcon size={18} />, onSelect: () => void asHtml() },
          ], { align: 'end', label: 'More' })}
        >
          <CaretDownIcon size={15} weight="bold" />
        </button>
      </div>
    </header>
  )
  const props: WorkProps = {
    template, content, bar, details: <DetailFields value={details} onChange={setDetails} library={scope.kind === 'library'} read={() => content.current().html} version={version} />,
    changed: (v) => {
      // The first report describes the template as it was opened.
      if (first.current === undefined) first.current = v
      else setVersion(v === first.current && !round ? null : v)
    },
  }
  return <Suspense fallback={<Loading />}>{template.source === 'blocks' && readDesign(template.design) ? <Builder {...props} /> : <HtmlTemplate key={round} {...props} />}</Suspense>
}

const reload = (scope: TemplateScope) => Promise.all([reloadTemplates(), scope.kind === 'mine' ? null : queries.invalidateQueries({ queryKey: ['admin'] })])

function DetailFields({ value, onChange, library, read, version }: { value: Details; onChange: (value: Details) => void; library: boolean; read: () => string; version: unknown }) {
  const { data = [] } = useTemplates()
  const [found, setFound] = useState<string[]>([])
  useEffect(() => {
    const timer = setTimeout(() => setFound(findPlaceholders(value.subject, read()).map((p) => p.label)), 500)
    return () => clearTimeout(timer)
  }, [version, value.subject])
  const offered = useSite((s) => s.templateCategories)
  const categories = [...new Set([...offered, ...data.map((t) => t.category)].filter(Boolean))]
  return (
    <>
      <TextField label="Name" value={value.name} maxLength={160} onChange={(name) => onChange({ ...value, name })} />
      <TextField label="Subject" maxLength={500} value={value.subject} onChange={(subject) => onChange({ ...value, subject })} hint="Filled in for you when the template is used." />
      <TextField label="Category" value={value.category} maxLength={80} list="template-categories" onChange={(category) => onChange({ ...value, category })} placeholder="None" />
      <datalist id="template-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      {library && <SwitchRow title="Visible to everyone" checked={value.published} onChange={(published) => onChange({ ...value, published })}>Hidden templates can only be seen here.</SwitchRow>}
      <div className="field">
        <span className="label">Blanks</span>
        {found.length ? <div className="row wrap" style={{ gap: 6 }}>{found.map((f) => <span key={f} className="chip" style={{ cursor: 'default' }}>{f}</span>)}</div> : <span className="hint">None yet. A blank such as {'{{first_name}}'} is filled in when the template is used.</span>}
      </div>
    </>
  )
}
