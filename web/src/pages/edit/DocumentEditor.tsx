import { useEffect, useRef, useState } from 'react'
import { PrinterIcon } from '@phosphor-icons/react'
import { printHtml } from '@/lib/frame'
import { passOn, useCommand, usePhone } from '@/lib/hooks'
import { IconButton, Loading, Problem, Segments } from '@/ui'
import { CodeEditor, type CodeHandle } from '@/parts/CodeEditor'
import { EditorTools, HtmlEditor, NO_MARKS, type Editor } from '@/parts/HtmlEditor'
import type { EditorProps } from './Edit'
import { Frame, readText, writeText } from './Frame'

/** Documents and web pages, written like in a word processor or as HTML. */
export default function DocumentEditor({ file, url, leave }: EditorProps) {
  const phone = usePhone()
  const [start, setStart] = useState<Awaited<ReturnType<typeof readText>> | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [mode, setMode] = useState<'write' | 'code'>('write')
  const [version, setVersion] = useState(0)
  const [marks, setMarks] = useState(NO_MARKS)
  const editor = useRef<Editor>(null)
  const code = useRef<CodeHandle>(null)
  useEffect(() => void readText(url).then((read) => { setText(read.text); setStart(read) }, setError), [url])
  const now = () => (mode === 'write' ? editor.current!.html() : code.current!.text())
  // Untouched text is passed on as it was, so that looking at the code changes nothing.
  const current = () => (version ? now() : text)
  const changed = () => setVersion((v) => v + 1)
  useCommand('p', () => printHtml(current()), Boolean(start))
  if (error) return <div className="splash"><Problem error={error} /></div>
  if (!start) return <Loading />
  return (
    <Frame
      file={file} leave={leave} version={version} make={async () => ({ blob: writeText(current(), start, 'text/html') })}
      extra={
        <>
          <Segments label="View" value={mode} onChange={(next) => { setText(current()); setMode(next) }} options={[{ value: 'write', label: 'Write' }, { value: 'code', label: phone ? 'HTML' : 'HTML code' }]} />
          {!phone && <IconButton label="Print, or save as PDF" onClick={() => printHtml(current())}><PrinterIcon size={20} /></IconButton>}
        </>
      }
    >
      {mode === 'write' ? (
        <div className="document">
          <EditorTools editor={editor} marks={marks} short={phone} />
          <div className="document-paper">
            <HtmlEditor ref={editor} start={text} label={file.name} pictures="inline" onChange={changed} onMarks={setMarks} onKey={(e) => passOn(e, 'p')} autoFocus />
          </div>
        </div>
      ) : (
        <div className="code-page"><CodeEditor ref={code} start={text} name={file.name} label={file.name} onChange={changed} autoFocus /></div>
      )}
    </Frame>
  )
}
