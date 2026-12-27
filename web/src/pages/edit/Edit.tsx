import { lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { motion } from 'motion/react'
import { useNavigate, useParams } from 'react-router'
import type { FileItem } from '@shared/types'
import { api } from '@/lib/api'
import { extensionOf } from '@/lib/format'
import { canEdit, kindOf } from '@/lib/kinds'
import { useTitle } from '@/lib/site'
import { contentUrl, spaceOf } from '@/lib/storage'
import { Button, Empty, Loading, Problem } from '@/ui'

const PhotoEditor = lazy(() => import('./PhotoEditor'))
const PdfEditor = lazy(() => import('./PdfEditor'))
const TextEditor = lazy(() => import('./TextEditor'))
const DocumentEditor = lazy(() => import('./DocumentEditor'))
const TableEditor = lazy(() => import('./TableEditor'))
const LONGEST_TEXT = 5_000_000

/** What every editor gets: the file, its contents as last saved, and a way out. */
export interface EditorProps { file: FileItem; url: string; leave: () => void }

/** Editing fills the window. Everything behind it, such as a message being written, stays as it was. */
export default function Edit() {
  const { file: id = '' } = useParams()
  const navigate = useNavigate()
  const { data: file, error, refetch } = useQuery({ queryKey: ['edit', id], queryFn: () => api.get<FileItem>('/files/stat', { id }), staleTime: Infinity, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false })
  useTitle(file?.name)
  const leave = () => void ((history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate(file?.parentId ? `/files/${spaceOf(id)}/${encodeURIComponent(file.parentId)}` : '/files'))
  const kind = file && kindOf(file)
  const Page = !file || file.isGoogleDoc || !canEdit(kind!) ? null : extensionOf(file.name) === 'svg' ? TextEditor : { image: PhotoEditor, pdf: PdfEditor, html: DocumentEditor, csv: TableEditor }[kind as 'image'] ?? TextEditor
  const long = file && Page && ![PhotoEditor, PdfEditor].includes(Page as typeof PhotoEditor) && file.size > LONGEST_TEXT
  return createPortal(
    <motion.div className="full editor" role="region" aria-label={file ? `Editing ${file.name}` : 'Editing'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
      {error ? (
        <div className="splash"><Problem error={error} retry={() => void refetch()} title="This file could not be opened" /><Button kind="quiet" onClick={leave}>Back</Button></div>
      ) : !file ? (
        <Loading />
      ) : !Page || long ? (
        <div className="splash"><Empty title={long ? 'This file is too long to edit here' : 'There is no editor for this type of file'} action={<Button kind="main" onClick={leave}>Back to files</Button>}>{long ? 'Up to 5 MB of text can be edited in the browser.' : 'Pictures, PDFs, tables, web pages, code and text files can be edited here.'}</Empty></div>
      ) : (
        <Suspense fallback={<Loading />}><Page key={file.id} file={file} url={contentUrl(file)} leave={leave} /></Suspense>
      )}
    </motion.div>,
    document.body,
  )
}
