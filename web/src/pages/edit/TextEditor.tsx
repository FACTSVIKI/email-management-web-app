import { useEffect, useRef, useState } from 'react'
import { Loading, Problem } from '@/ui'
import { CodeEditor, type CodeHandle } from '@/parts/CodeEditor'
import type { EditorProps } from './Edit'
import { Frame, readText, writeText } from './Frame'

/** Notes, settings files and code. */
export default function TextEditor({ file, url, leave }: EditorProps) {
  const [start, setStart] = useState<Awaited<ReturnType<typeof readText>> | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [version, setVersion] = useState(0)
  const editor = useRef<CodeHandle>(null)
  useEffect(() => void readText(url).then(setStart, setError), [url])
  if (error) return <div className="splash"><Problem error={error} /></div>
  if (!start) return <Loading />
  return (
    <Frame file={file} leave={leave} version={version} make={async () => ({ blob: writeText(editor.current!.text(), start, file.mime.startsWith('text/') || file.mime.includes('json') || file.mime.includes('xml') ? file.mime : 'text/plain') })}>
      <div className="code-page"><CodeEditor ref={editor} start={start.text === '\n' ? '' : start.text} name={file.name} label={file.name} onChange={() => setVersion((v) => v + 1)} autoFocus /></div>
    </Frame>
  )
}
