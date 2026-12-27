import { useEffect, useRef, useState } from 'react'
import { useNearby } from '@/lib/hooks'
import { drawPage, openPdf, type PDFDocumentProxy } from '@/lib/pdf'
import { askFor, Loading, Problem } from '@/ui'

/** All pages of a PDF under each other. Each is drawn when it comes near the screen. */
export default function PdfView({ url, width }: { url: string; width: number }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [sizes, setSizes] = useState<number[]>([])
  useEffect(() => {
    let gone = false
    let opened: PDFDocumentProxy | null = null
    setDoc(null)
    setError(null)
    openPdf(url, (again) => askFor({ title: 'This PDF needs a password', action: 'Open', input: { label: again ? 'That was not right. Try again.' : 'Password' } })).then(
      async (pdf) => {
        opened = pdf
        const first = (await pdf.getPage(1)).getViewport({ scale: 1 })
        if (gone) return void pdf.loadingTask.destroy()
        setSizes(Array.from({ length: pdf.numPages }, () => first.height / first.width))
        setDoc(pdf)
      },
      (e) => !gone && setError(e),
    )
    return () => {
      gone = true
      void opened?.loadingTask.destroy()
    }
  }, [url])
  if (error) return <Problem error={error} title="This PDF can’t be shown" />
  if (!doc) return <Loading />
  return (
    <div className="pdf-pages">
      {sizes.map((ratio, i) => <PdfPage key={i} doc={doc} index={i} ratio={ratio} width={width} />)}
    </div>
  )
}

function PdfPage({ doc, index, ratio, width }: { doc: PDFDocumentProxy; index: number; ratio: number; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(index < 2)
  const [shape, setShape] = useState(ratio)
  const box = useNearby<HTMLDivElement>(() => setNear(true), !near)
  useEffect(() => {
    if (!near) return
    void doc.getPage(index + 1).then((page) => {
      const view = page.getViewport({ scale: 1 })
      setShape(view.height / view.width)
      if (canvas.current) return drawPage(page, canvas.current, width)
    }).catch(() => {})
  }, [doc, index, near, width])
  return (
    <div ref={box} className="pdf-page" style={{ width, height: width * shape }}>
      <canvas ref={canvas} role="img" aria-label={`Page ${index + 1}`} />
    </div>
  )
}
