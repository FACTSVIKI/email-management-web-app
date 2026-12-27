import { useState } from 'react'
import { create } from 'zustand'
import { LayoutIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'
import { fillPlaceholders, findPlaceholders, type Placeholder } from '@shared/placeholders'
import type { Template, TemplateSummary } from '@shared/types'
import { api } from '@/lib/api'
import { queries } from '@/lib/query'
import { currentMe } from '@/lib/session'
import { templateQuery, useTemplates } from '@/lib/templates'
import { AreaField, Bones, Button, Empty, LinkButton, Modal, Problem, TextField, toastError } from '@/ui'
import { TemplateThumb } from './TemplateThumb'

export interface FilledTemplate { subject: string; html: string }
interface Request { suggest: Record<string, string>; template?: Template; answer: (template: FilledTemplate | null) => void }
const usePicker = create<{ request: Request | null; key: number }>(() => ({ request: null, key: 0 }))

/** Lets someone choose a template and fill in its blanks. `suggest` holds values that are already known. */
export const pickTemplate = (suggest: Record<string, string>) => new Promise<FilledTemplate | null>((answer) => usePicker.setState((s) => ({ request: { suggest, answer }, key: s.key + 1 })))
/** Only the second half, for a template that was chosen elsewhere. */
export const fillTemplate = (template: Template, suggest: Record<string, string>) =>
  findPlaceholders(template.subject, template.html).length
    ? new Promise<FilledTemplate | null>((answer) => usePicker.setState((s) => ({ request: { suggest, template, answer }, key: s.key + 1 })))
    : Promise.resolve({ subject: template.subject, html: template.html })

/** What this app can fill in by itself. */
export function knownValues(sender: { name: string; email: string }, to?: { name: string; email: string }): Record<string, string> {
  const today = new Date()
  const first = to?.name.trim().split(/\s+/)[0] ?? ''
  return {
    ...remembered(),
    my_name: sender.name, my_email: sender.email, sender_name: sender.name, sender_email: sender.email,
    date: today.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }), today: today.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }), year: String(today.getFullYear()),
    ...(to ? { name: first || to.name, first_name: first, last_name: to.name.trim().split(/\s+/).slice(1).join(' '), full_name: to.name, email: to.email, recipient_name: to.name } : {}),
  }
}

/** Things like a company name are the same every time, so the last answer is offered again. */
const LASTING = /company|business|organi[sz]ation|address|phone|website|url|brand|store|shop|city|currency|bank|iban|signature|role|title|my_|unsubscribe/
const memory = () => `blanks:${currentMe()?.id}`
const remembered = (): Record<string, string> => JSON.parse(localStorage.getItem(memory()) ?? '{}')
function remember(values: Record<string, string>) {
  const lasting = Object.entries(values).filter(([key, value]) => value && LASTING.test(key))
  if (lasting.length) localStorage.setItem(memory(), JSON.stringify({ ...remembered(), ...Object.fromEntries(lasting) }))
}

export function TemplatePicker() {
  const { request, key } = usePicker()
  const finish = (template: FilledTemplate | null) => {
    request?.answer(template)
    usePicker.setState({ request: null })
  }
  return <Modal open={request !== null} onClose={() => finish(null)} title={request?.template ? 'Fill in the blanks' : 'Use a template'} width={request?.template ? 520 : 860}>{request && <Steps key={key} request={request} finish={finish} />}</Modal>
}

function Steps({ request, finish }: { request: Request; finish: (template: FilledTemplate | null) => void }) {
  const [chosen, setChosen] = useState<Template | null>(request.template ?? null)
  const [busy, setBusy] = useState<number | null>(null)
  const use = (t: Template) => {
    if (findPlaceholders(t.subject, t.html).length) setChosen(t)
    else finish({ subject: t.subject, html: t.html })
    void api.post(`/templates/${t.id}/used`).catch(() => {})
  }
  const choose = async (t: TemplateSummary) => {
    setBusy(t.id)
    try {
      use(await queries.fetchQuery(templateQuery(t)))
    } catch (error) {
      toastError(error)
    } finally {
      setBusy(null)
    }
  }
  if (chosen) return <Blanks template={chosen} suggest={request.suggest} back={request.template ? undefined : () => setChosen(null)} finish={finish} />
  return <Gallery choose={(t) => void choose(t)} busy={busy} close={() => finish(null)} />
}

function Gallery({ choose, busy, close }: { choose: (t: TemplateSummary) => void; busy: number | null; close: () => void }) {
  const { data, error, refetch } = useTemplates()
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  if (error) return <Problem error={error} retry={() => void refetch()} />
  if (!data) return <Bones rows={5} height={40} />
  if (!data.length) return <Empty icon={<LayoutIcon size={36} />} title="No templates yet" action={<LinkButton to="/templates/new" kind="main" onClick={close}>Make a template</LinkButton>}>Build one, or bring in your own HTML.</Empty>
  const categories = [...new Set(data.map((t) => (t.owner === 'me' ? 'Mine' : t.category)).filter(Boolean))]
  const shown = data.filter((t) => (!category || (category === 'Mine' ? t.owner === 'me' : t.category === category)) && `${t.name} ${t.subject} ${t.category}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="with-icon">
        <MagnifyingGlassIcon size={18} />
        <input className="input" placeholder="Search templates" aria-label="Search templates" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="row wrap" role="group" aria-label="Category" style={{ gap: 6 }}>
        {['', ...categories].map((c) => <button key={c} type="button" className="chip" aria-pressed={category === c} onClick={() => setCategory(c)}>{c || 'All'}</button>)}
      </div>
      {shown.length ? (
        <div className="thumbs" style={{ minHeight: 320 }}>
          {shown.map((t) => (
            <button key={t.id} type="button" className="thumb-card" onClick={() => choose(t)} aria-busy={busy === t.id} style={{ opacity: busy && busy !== t.id ? 0.5 : 1 }}>
              <TemplateThumb template={t} />
              <span className="cut">{t.name}</span>
            </button>
          ))}
        </div>
      ) : (
        <Empty title="No template matches" />
      )}
    </div>
  )
}

function Blanks({ template, suggest, back, finish }: { template: Template; suggest: Record<string, string>; back?: () => void; finish: (template: FilledTemplate) => void }) {
  const blanks: Placeholder[] = findPlaceholders(template.subject, template.html)
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(blanks.map((b) => [b.key, suggest[b.key] ?? ''])))
  const long = (key: string) => /message|text|note|description|details|body|intro|address/.test(key)
  const use = () => {
    remember(values)
    finish({ subject: fillPlaceholders(template.subject, values, { html: false }), html: fillPlaceholders(template.html, values, { html: true }) })
  }
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); use() }}>
      <p className="dim">{template.name} has {blanks.length === 1 ? 'one blank' : `${blanks.length} blanks`}. What you leave empty stays visible in the text, so you can fill it in there.</p>
      <div className="form-2">
        {blanks.map((b, i) => {
          const props = { label: b.label, value: values[b.key]!, onChange: (v: string) => setValues({ ...values, [b.key]: v }), ...(i === 0 ? { 'data-autofocus': '' } : {}) }
          return long(b.key) ? <div key={b.key} style={{ gridColumn: '1 / -1' }}><AreaField {...props} rows={2} /></div> : <TextField key={b.key} {...props} />
        })}
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        {back && <Button kind="quiet" onClick={back} style={{ marginRight: 'auto' }}>Other template</Button>}
        <Button type="submit" kind="main">Use template</Button>
      </div>
    </form>
  )
}
