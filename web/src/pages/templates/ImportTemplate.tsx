import { useState } from 'react'
import { FileHtmlIcon } from '@phosphor-icons/react'
import { useNavigate } from 'react-router'
import { api, formOf } from '@/lib/api'
import { pickFiles } from '@/lib/files'
import { incoming, type TemplateScope } from '@/lib/templates'
import { AreaField, Button, FormProblem, Modal, Segments, TextField, useForm } from '@/ui'

/** Brings in a template made elsewhere: a file, a web page or copied HTML. It opens in the editor before anything is saved. */
export function ImportTemplate({ open, close, scope }: { open: boolean; close: () => void; scope: TemplateScope }) {
  return <Modal open={open} onClose={close} title="Import a template" width={560}><Import close={close} scope={scope} /></Modal>
}

function Import({ close, scope }: { close: () => void; scope: TemplateScope }) {
  const navigate = useNavigate()
  const [from, setFrom] = useState<'file' | 'web' | 'paste'>('file')
  const [over, setOver] = useState(false)
  const form = useForm({ url: '', html: '' })
  const show = (result: { html: string; name: string }) => {
    incoming.current = result
    close()
    void navigate(`${scope.home}/new?kind=import`)
  }
  const read = (file: File) => form.submit(async () => show(await api.post('/templates/import', formOf({ file }))))()
  return (
    <form
      className="form" ref={form.ref}
      onSubmit={form.submit(async ({ url, html }) => {
        if (from === 'web') show(await api.post('/templates/import', { url }))
        else if (from === 'paste') show(await api.post('/templates/import', formOf({ file: new File([html], 'Pasted template.html', { type: 'text/html' }) })))
      })}
    >
      <Segments label="Import from" value={from} onChange={(v) => { setFrom(v); form.setProblem('') }} options={[{ value: 'file', label: 'File' }, { value: 'web', label: 'Web address' }, { value: 'paste', label: 'Paste HTML' }]} />
      <FormProblem>{form.problem || form.errorOf('url') || form.errorOf('html') || form.errorOf('file')}</FormProblem>
      {from === 'file' && (
        <button
          type="button" className="drop-box" data-over={over} disabled={form.busy}
          onClick={() => void pickFiles({ accept: '.html,.htm,.zip,.eml,.mjml,text/html,application/zip' }).then(([f]) => f && read(f))}
          onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files[0]) void read(e.dataTransfer.files[0]) }}
        >
          <FileHtmlIcon size={34} />
          <strong>{form.busy ? 'Reading the template…' : 'Choose a file or drop it here'}</strong>
          <span className="small faint">An HTML file, or a ZIP with the HTML and its pictures, as Mailchimp, Brevo, Stripo, BEE and others export it.</span>
        </button>
      )}
      {from === 'web' && <><TextField label="Address of the template" value={form.values.url} onChange={(url) => form.set('url', url)} placeholder="https://" inputMode="url" spellCheck={false} autoFocus hint="Any page with an email on it, for example the “View in browser” link of a newsletter." /><Button type="submit" kind="main" busy={form.busy} disabled={!form.values.url.trim()} style={{ alignSelf: 'flex-start' }}>Import</Button></>}
      {from === 'paste' && <><AreaField label="HTML" rows={9} value={form.values.html} onChange={(html) => form.set('html', html)} spellCheck={false} autoFocus style={{ fontFamily: 'var(--mono)', fontSize: 13.5 }} /><Button type="submit" kind="main" busy={form.busy} disabled={!form.values.html.trim()} style={{ alignSelf: 'flex-start' }}>Import</Button></>}
      <p className="faint small">Scripts and tracking pixels are left out. Fields such as *|FNAME|* turn into blanks you fill in when you use the template.</p>
    </form>
  )
}
