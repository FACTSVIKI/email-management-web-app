import { useEffect, useRef, useState } from 'react'
import { DesktopIcon, DeviceMobileIcon } from '@phosphor-icons/react'
import { policy, withHead } from '@/lib/frame'
import { useDebounced, usePhone } from '@/lib/hooks'
import { Segments } from '@/ui'
import { BlankButton } from '@/parts/Blanks'
import { CodeEditor, type CodeHandle } from '@/parts/CodeEditor'
import { EditorTools, HtmlEditor, NO_MARKS, type Editor } from '@/parts/HtmlEditor'
import type { WorkProps } from './TemplateEditor'

const EMPTY = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { margin: 0; background: #eeeeec; }
  .message { max-width: 600px; margin: 32px auto; padding: 40px; background: #ffffff; font: 16px/1.6 Arial, sans-serif; color: #1d1d1f; }
</style>
</head>
<body>
  <div class="message">
    <h1>Your heading</h1>
    <p>Hello {{first_name}},</p>
    <p>Write or paste your template here.</p>
  </div>
</body>
</html>
`

/** Own HTML and templates from elsewhere, changed by hand: on the page itself or in the code. */
export default function HtmlTemplate({ template, content, changed, details, bar }: WorkProps) {
  const phone = usePhone()
  const [text, setText] = useState(template.html || EMPTY)
  const [mode, setMode] = useState<'visual' | 'code' | 'details'>(template.html ? 'visual' : 'code')
  const [narrow, setNarrow] = useState(false)
  const [marks, setMarks] = useState(NO_MARKS)
  const [version, setVersion] = useState(0)
  const [live, setLive] = useState(text)
  const editor = useRef<Editor>(null)
  const code = useRef<CodeHandle>(null)
  // Untouched HTML is kept to the letter. Reading it back from the page would rewrite it.
  const touched = useRef(false)
  const now = () => (!touched.current ? text : mode === 'visual' ? (editor.current?.html() ?? text) : mode === 'code' ? (code.current?.text() ?? text) : text)
  content.current = () => ({ html: now(), design: null })
  const change = () => { touched.current = true; setVersion((v) => v + 1) }
  useEffect(() => changed(version), [version])
  const settled = useDebounced(version, 350)
  useEffect(() => { if (mode === 'code') setLive(now()) }, [settled])
  const go = (next: typeof mode) => {
    const current = now()
    touched.current = false
    setText(current)
    setLive(current)
    setMode(next)
  }
  const preview = <iframe className="canvas" data-narrow={narrow || phone} title="Preview" sandbox="" srcDoc={withHead(live, policy('all'))} />
  return (
    <>
      {bar({
        left: (
          <>
            {!phone && mode === 'code' && <Segments label="Screen" value={narrow ? 'phone' : 'desktop'} onChange={(v) => setNarrow(v === 'phone')} options={[{ value: 'desktop', label: '', icon: <DesktopIcon size={18} aria-label="Computer" /> }, { value: 'phone', label: '', icon: <DeviceMobileIcon size={18} aria-label="Phone" /> }]} />}
            <Segments label="Edit" value={mode} onChange={go} options={[{ value: 'visual', label: 'Write' }, { value: 'code', label: phone ? 'HTML' : 'HTML code' }, ...(phone ? [{ value: 'details' as const, label: 'Details' }] : [])]} />
          </>
        ),
      })}
      <div className="editor-main">
        {mode === 'visual' ? (
          <div className="document">
            <EditorTools editor={editor} marks={marks} short={phone}><BlankButton insert={(t) => editor.current?.command('insertText', t)} /></EditorTools>
            <div className="document-paper"><HtmlEditor ref={editor} start={text} label="Template" pictures="inline" onChange={change} onMarks={setMarks} /></div>
          </div>
        ) : mode === 'code' ? (
          <>
            <div className="code-page"><CodeEditor ref={code} start={text} name="template.html" label="HTML of the template" onChange={change} autoFocus={!phone} /></div>
            {!phone && <div className="canvas-room code-preview">{preview}</div>}
          </>
        ) : null}
        {(!phone || mode === 'details') && <aside className="editor-side" style={phone ? { height: 'auto', flex: 1 } : undefined}><div className="editor-options scroll">{details}</div></aside>}
      </div>
    </>
  )
}
