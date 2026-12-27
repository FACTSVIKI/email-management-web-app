import { FileAudioIcon, FileCodeIcon, FileCsvIcon, FileDocIcon, FileHtmlIcon, FileIcon, FileImageIcon, FilePdfIcon, FilePptIcon, FileTextIcon, FileVideoIcon, FileXlsIcon, FileZipIcon, FolderIcon, type Icon } from '@phosphor-icons/react'
import { extensionOf } from './format'

/** What kind of thing a file is, which decides its icon, its preview and which editor opens it. */
export type Kind = 'folder' | 'image' | 'pdf' | 'video' | 'audio' | 'document' | 'sheet' | 'slides' | 'csv' | 'html' | 'code' | 'text' | 'archive' | 'mail' | 'other'

const CODE = ['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'css', 'scss', 'less', 'json', 'jsonc', 'xml', 'svg', 'yml', 'yaml', 'toml', 'ini', 'conf', 'env', 'sh', 'bash', 'ps1', 'bat', 'py', 'rb', 'php', 'java', 'kt', 'c', 'h', 'cpp', 'cs', 'go', 'rs', 'swift', 'sql', 'lua', 'r', 'vue', 'svelte', 'graphql', 'dockerfile']
const BY_EXTENSION: Record<string, Kind> = {
  pdf: 'pdf', csv: 'csv', tsv: 'csv', html: 'html', htm: 'html', txt: 'text', md: 'text', markdown: 'text', log: 'text', rtf: 'document', eml: 'mail',
  doc: 'document', docx: 'document', odt: 'document', pages: 'document', xls: 'sheet', xlsx: 'sheet', ods: 'sheet', numbers: 'sheet', ppt: 'slides', pptx: 'slides', odp: 'slides', key: 'slides',
  zip: 'archive', rar: 'archive', '7z': 'archive', gz: 'archive', tar: 'archive', ics: 'text', vcf: 'text', srt: 'text',
}

export function kindOf(file: { name: string; mime: string; isFolder?: boolean }): Kind {
  if (file.isFolder) return 'folder'
  const mime = file.mime.toLowerCase()
  const extension = extensionOf(file.name)
  if (extension === 'svg') return 'image'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.includes('google-apps.document')) return 'document'
  if (mime.includes('google-apps.spreadsheet')) return 'sheet'
  if (mime.includes('google-apps.presentation')) return 'slides'
  if (BY_EXTENSION[extension]) return BY_EXTENSION[extension]
  if (CODE.includes(extension)) return 'code'
  if (mime === 'application/pdf') return 'pdf'
  if (mime === 'text/csv') return 'csv'
  if (mime === 'text/html') return 'html'
  if (mime === 'message/rfc822') return 'mail'
  if (mime.startsWith('text/')) return 'text'
  if (mime.includes('json') || mime.includes('xml')) return 'code'
  if (/zip|compressed|tar/.test(mime)) return 'archive'
  return 'other'
}

export const KIND_ICONS: Record<Kind, Icon> = {
  folder: FolderIcon, image: FileImageIcon, pdf: FilePdfIcon, video: FileVideoIcon, audio: FileAudioIcon, document: FileDocIcon, sheet: FileXlsIcon, slides: FilePptIcon,
  csv: FileCsvIcon, html: FileHtmlIcon, code: FileCodeIcon, text: FileTextIcon, archive: FileZipIcon, mail: FileTextIcon, other: FileIcon,
}
export const KIND_NAMES: Record<Kind, string> = { folder: 'Folder', image: 'Picture', pdf: 'PDF', video: 'Video', audio: 'Sound', document: 'Document', sheet: 'Spreadsheet', slides: 'Slides', csv: 'Table', html: 'Web page', code: 'Code', text: 'Text', archive: 'Archive', mail: 'Message', other: 'File' }

/** Kinds this app can open in an editor of its own. */
export const canEdit = (kind: Kind) => ['image', 'pdf', 'csv', 'html', 'code', 'text'].includes(kind)
export const canPreview = (kind: Kind) => ['image', 'pdf', 'video', 'audio', 'csv', 'html', 'code', 'text'].includes(kind)
