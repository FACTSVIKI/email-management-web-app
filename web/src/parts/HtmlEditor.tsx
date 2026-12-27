import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import {
  ArrowClockwiseIcon, ArrowCounterClockwiseIcon, EraserIcon, HighlighterIcon, ImageIcon, LinkIcon, ListBulletsIcon, ListNumbersIcon, PaintBucketIcon, TextAlignCenterIcon, TextAlignLeftIcon, TextAlignRightIcon, TextBIcon, TextItalicIcon,
  TextStrikethroughIcon, TextTIcon, TextUnderlineIcon, TrashIcon,
} from '@phosphor-icons/react'
import type { Upload } from '@shared/types'
import { api, formOf } from '@/lib/api'
import { pickFiles, shrinkPicture } from '@/lib/files'
import { escapeHtml } from '@/lib/format'
import { COLUMN, isFullPage, isPlain, policy, SANDBOX, withHead } from '@/lib/frame'
import { passOn, useEvent } from '@/lib/hooks'
import { askFor, Button, closeMenu, dismissToast, IconButton, openMenu, SmallSelect, toast, toastError } from '@/ui'

/**
 * Writes real HTML. The text lives in a frame of its own, so a template keeps all of its layout and
 * styles while it is edited, and nothing in it can touch the app around it.
 */
export interface Editor {
  html(): string
  /** Swaps the whole text, for example for a template. */
  load(html: string): void
  insert(html: string): void
  addPictures(files: File[]): Promise<void>
  focus(atStart?: boolean): void
  command(name: string, value?: string): void
  doc(): Document | null
  isPage(): boolean
}
export interface Marks { bold: boolean; italic: boolean; underline: boolean; strikeThrough: boolean; insertUnorderedList: boolean; insertOrderedList: boolean; justifyCenter: boolean; justifyRight: boolean; size: string; link: HTMLAnchorElement | null }
const NO_MARKS: Marks = { bold: false, italic: false, underline: false, strikeThrough: false, insertUnorderedList: false, insertOrderedList: false, justifyCenter: false, justifyRight: false, size: '3', link: null }

interface Props {
  ref: Ref<Editor>
  start: string
  label: string
  /** Pictures go up as files for messages, and travel inside the text for templates and signatures. */
  pictures: 'upload' | 'inline'
  onChange: () => void
  onMarks?: (marks: Marks) => void
  onKey?: (event: KeyboardEvent) => void
  onDragFiles?: () => void
  onOtherFiles?: (files: File[]) => void
  autoFocus?: boolean
  placeholder?: string
}

const FRAGMENT = 'body{padding:18px 20px;font:14px/1.5 Arial,Helvetica,sans-serif;color:#1d1d1f;overflow-wrap:break-word}blockquote{margin:0 0 0 .8ex;border-left:2px solid #c9ccd1;padding-left:1ex}pre{white-space:pre-wrap}body[data-empty]:not(:focus)::before,body[data-empty]:focus::before{content:attr(data-empty);position:absolute;color:#85888e;pointer-events:none}'
/** Whole pages keep the margin they have in a browser. Everything here is taken out again before the page is saved. */
const head = (full: boolean, plain: boolean) =>
  `${policy('all').replace('<meta', '<meta data-np-editor')}<style data-np-editor>html{color-scheme:light}body{min-height:${full && !plain ? 'calc(100vh - 48px)' : '100vh'};box-sizing:border-box;outline:none;caret-color:#000}img{max-width:100%;cursor:pointer}${plain ? COLUMN : full ? '' : `body{margin:0}${FRAGMENT}`}</style>`

export function HtmlEditor({ ref, start, label, pictures, onChange, onMarks, onKey, onDragFiles, onOtherFiles, autoFocus, placeholder }: Props) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [source, setSource] = useState(start)
  const full = useMemo(() => isFullPage(source), [source])
  const page = useMemo(() => withHead(source || '<div><br></div>', head(full, full && isPlain(source))), [source, full])
  const doc = () => frame.current?.contentDocument ?? null
  const changed = useEvent(() => { hint(); onChange() })
  const marks = useEvent(() => onMarks?.(readMarks(doc()!)))
  const key = useEvent((e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      void editLink(self, frame.current!)
    } else if (e.key === 'Tab' && !e.ctrlKey && doc()?.getSelection()?.anchorNode?.parentElement?.closest('li')) {
      e.preventDefault()
      self.command(e.shiftKey ? 'outdent' : 'indent')
    } else {
      onKey?.(e)
      passOn(e, 's')
    }
  })
  const hint = () => {
    const body = doc()?.body
    if (!body || full || !placeholder) return
    const empty = !body.textContent?.trim() && !body.querySelector('img,li,table,hr')
    if (empty) body.dataset.empty = placeholder
    else delete body.dataset.empty
  }

  const addPictures = async (files: File[]) => {
    const working = toast('Adding the picture…', { busy: true, duration: Infinity })
    try {
      for (const file of files) {
        const src = pictures === 'inline' ? await shrinkPicture(file) : `/api/uploads/${(await api.post<Upload>('/uploads', formOf({ file }))).id}`
        self.insert(`<img src="${src}" alt="" style="max-width:100%;height:auto">`)
      }
    } catch (error) {
      toastError(error)
    } finally {
      dismissToast(working)
    }
  }
  const takeFiles = (files: File[]) => {
    const images = files.filter((f) => /^image\/(png|jpe?g|gif|webp)$/.test(f.type))
    if (images.length) void addPictures(images)
    const others = files.filter((f) => !images.includes(f))
    if (others.length) onOtherFiles?.(others)
  }
  const pasted = useEvent((e: ClipboardEvent) => {
    const html = e.clipboardData?.getData('text/html')
    const files = [...(e.clipboardData?.files ?? [])]
    if (html) {
      e.preventDefault()
      self.insert(cleanPaste(html))
    } else if (files.length) {
      e.preventDefault()
      takeFiles(files)
    }
  })
  const dragged = useEvent((e: DragEvent) => {
    if (!e.dataTransfer?.types.includes('Files')) return
    e.preventDefault()
    onDragFiles?.()
  })
  const pictureClicked = useEvent((e: MouseEvent) => {
    const image = e.target as HTMLImageElement
    if (image.tagName === 'IMG') pictureMenu(image, frame.current!, changed, takeNew)
  })
  const takeNew = async (image: HTMLImageElement) => {
    const [file] = await pickFiles({ accept: 'image/png,image/jpeg,image/gif,image/webp' })
    if (!file) return
    try {
      image.src = pictures === 'inline' ? await shrinkPicture(file) : `/api/uploads/${(await api.post<Upload>('/uploads', formOf({ file }))).id}`
      image.removeAttribute('srcset')
      changed()
    } catch (error) {
      toastError(error)
    }
  }

  const loaded = () => {
    const d = doc()
    if (!d?.body) return
    d.body.contentEditable = 'true'
    d.body.setAttribute('role', 'textbox')
    d.body.setAttribute('aria-multiline', 'true')
    d.body.setAttribute('aria-label', label)
    d.body.spellcheck = true
    try {
      d.execCommand('defaultParagraphSeparator', false, 'div')
      d.execCommand('styleWithCSS', false, 'true')
    } catch {
      // Older browsers lack these; the text is still editable.
    }
    d.addEventListener('input', changed)
    d.addEventListener('selectionchange', marks)
    d.addEventListener('keydown', key)
    d.addEventListener('paste', pasted)
    d.addEventListener('dragenter', dragged)
    d.addEventListener('dragover', dragged)
    d.addEventListener('pointerdown', closeMenu)
    d.addEventListener('click', pictureClicked)
    d.addEventListener('click', (e) => (e.target as Element).closest?.('a') && e.preventDefault())
    hint()
    if (autoFocus) self.focus(true)
  }

  const self: Editor = {
    doc,
    addPictures,
    isPage: () => full,
    html: () => {
      const d = doc()
      if (!d?.body) return source
      if (!full) return d.body.innerHTML.trim()
      const copy = d.documentElement.cloneNode(true) as HTMLElement
      copy.querySelectorAll('[data-np-editor]').forEach((el) => el.remove())
      const body = copy.querySelector('body')!
      for (const name of ['contenteditable', 'role', 'aria-multiline', 'aria-label', 'spellcheck']) body.removeAttribute(name)
      return `<!DOCTYPE html>\n${copy.outerHTML}`
    },
    load: (html) => {
      setSource(html === source ? `${html} ` : html)
      onChange()
    },
    insert: (html) => {
      const d = doc()
      if (!d) return
      if (!d.body.contains(d.getSelection()?.anchorNode ?? null)) self.focus()
      else d.body.focus()
      d.execCommand('insertHTML', false, html)
      changed()
    },
    focus: (atStart) => {
      const d = doc()
      if (!d) return
      frame.current!.focus()
      d.body.focus()
      if (!atStart) return
      const range = d.createRange()
      range.setStart(d.body.firstElementChild && !full ? d.body.firstElementChild : d.body, 0)
      range.collapse(true)
      const selection = d.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      frame.current!.contentWindow?.scrollTo(0, 0)
    },
    command: (name, value) => {
      const d = doc()
      if (!d) return
      d.body.focus()
      d.execCommand(name, false, value)
      if (name === 'fontSize' && value === '3') d.querySelectorAll<HTMLElement>('[style*="medium"]').forEach((el) => el.style.fontSize === 'medium' && (el.style.fontSize = ''))
      marks()
      changed()
    },
  }
  useImperativeHandle(ref, () => self)
  useEffect(() => hint)

  return <iframe ref={frame} title={label} sandbox={SANDBOX} srcDoc={page} onLoad={loaded} />
}

export function readMarks(doc: Document): Marks {
  const on = (name: string) => {
    try {
      return doc.queryCommandState(name)
    } catch {
      return false
    }
  }
  const node = doc.getSelection()?.anchorNode
  const element = node instanceof doc.defaultView!.Element ? node : node?.parentElement
  // Browsers name sizes after their own scale, so the page's usual size is recognized by comparison.
  const px = (el?: Element | null) => (el ? parseFloat(doc.defaultView!.getComputedStyle(el).fontSize) : 0)
  const size = px(element) === px(doc.body) ? '3' : doc.queryCommandValue('fontSize') || '3'
  return {
    ...NO_MARKS, bold: on('bold'), italic: on('italic'), underline: on('underline'), strikeThrough: on('strikeThrough'), insertUnorderedList: on('insertUnorderedList'), insertOrderedList: on('insertOrderedList'),
    justifyCenter: on('justifyCenter'), justifyRight: on('justifyRight'), size, link: element?.closest('a') ?? null,
  }
}

const KEEP_STYLES = ['color', 'background-color', 'font-weight', 'font-style', 'text-decoration', 'text-decoration-line', 'text-align', 'font-size', 'border', 'border-collapse', 'padding', 'width', 'height', 'vertical-align', 'list-style-type']
const DROP = 'script,style,meta,link,title,iframe,object,embed,base,form,input,button,select,textarea,svg,noscript,template'

/** Keeps the look of pasted text but leaves out everything only its old page needed. */
export function cleanPaste(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll(DROP).forEach((el) => el.remove())
  for (const el of doc.body.querySelectorAll<HTMLElement>('*')) {
    if (el.tagName.includes(':')) {
      el.replaceWith(...el.childNodes)
      continue
    }
    const style = KEEP_STYLES.map((name) => [name, el.style?.getPropertyValue(name)] as const).filter(([name, value]) => value && !/url\(|expression/i.test(value) && !(name === 'background-color' && /transparent|rgba\(0, 0, 0, 0\)/.test(value)))
    for (const { name } of [...el.attributes]) if (!['href', 'src', 'alt', 'width', 'height', 'colspan', 'rowspan', 'border', 'cellpadding', 'cellspacing', 'align', 'valign'].includes(name)) el.removeAttribute(name)
    if (style.length) el.setAttribute('style', style.map(([name, value]) => `${name}:${value}`).join(';'))
    if (el instanceof HTMLAnchorElement && !/^(https?|mailto|tel):/i.test(el.getAttribute('href') ?? '')) el.removeAttribute('href')
    if (el instanceof HTMLImageElement && !/^(https?:|data:image\/)/i.test(el.getAttribute('src') ?? '')) el.remove()
  }
  // Word and Google Docs wrap everything in one bold tag that is not meant to be bold.
  const only = doc.body.children.length === 1 ? doc.body.firstElementChild : null
  return only?.tagName === 'B' && only.querySelector('p,div,li') ? only.innerHTML : doc.body.innerHTML.replace(/<!--[\s\S]*?-->/g, '')
}

const spot = (element: Element, frame: HTMLIFrameElement) => {
  const inner = element.getBoundingClientRect()
  const outer = frame.getBoundingClientRect()
  return { x: outer.left + Math.max(8, inner.left), y: Math.min(outer.bottom - 40, outer.top + Math.max(12, Math.min(inner.bottom, inner.top + 60))) }
}

function pictureMenu(image: HTMLImageElement, frame: HTMLIFrameElement, changed: () => void, replace: (image: HTMLImageElement) => Promise<void>) {
  const width = (value: string) => () => {
    image.removeAttribute('width')
    image.removeAttribute('height')
    image.style.width = value
    image.style.height = 'auto'
    image.style.maxWidth = '100%'
    changed()
  }
  openMenu(spot(image, frame), [
    { title: 'Picture' },
    { label: 'Small', onSelect: width('200px') }, { label: 'Medium', onSelect: width('380px') }, { label: 'Full width', onSelect: width('100%') }, { label: 'Original size', onSelect: width('auto') },
    'line',
    { label: 'Replace', icon: <ImageIcon size={18} />, onSelect: () => void replace(image) },
    { label: 'Description', icon: <TextTIcon size={18} />, onSelect: () => void askFor({ title: 'Describe the picture', action: 'Save', input: { label: 'Description', value: image.alt, hint: 'Read aloud to people who can’t see it, and shown when pictures are off.' } }).then((alt) => { if (alt !== null) { image.alt = alt; changed() } }) },
    { label: 'Remove', icon: <TrashIcon size={18} />, onSelect: () => { image.remove(); changed() } },
  ], { label: 'Picture' })
}

/** Adds a link, or changes the one the cursor is in. */
export async function editLink(editor: Pick<Editor, 'doc' | 'command'>, frame: HTMLIFrameElement) {
  const doc = editor.doc()
  if (!doc) return
  const selection = doc.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
  const link = readMarks(doc).link
  const at = link ?? (range && !range.collapsed ? (range.commonAncestorContainer.nodeType === 1 ? (range.commonAncestorContainer as Element) : range.commonAncestorContainer.parentElement) : null)
  const restore = () => {
    const start = range?.startContainer
    ;((start?.nodeType === 1 ? (start as Element) : start?.parentElement)?.closest<HTMLElement>('[contenteditable=true]') ?? doc.body).focus()
    if (range) {
      selection!.removeAllRanges()
      selection!.addRange(range)
    }
  }
  openMenu(at ? spot(at, frame) : { x: frame.getBoundingClientRect().left + 30, y: frame.getBoundingClientRect().top + 30 }, (close) => (
    <form
      className="form" style={{ gap: 10, padding: 8, width: 290 }}
      onSubmit={(e) => {
        e.preventDefault()
        e.stopPropagation()
        const typed = (new FormData(e.currentTarget).get('url') as string).trim()
        close()
        if (!typed) return
        const url = /^(https?:|mailto:|tel:|\{\{)/i.test(typed) ? typed : /^[^\s/@]+@[^\s/@]+$/.test(typed) ? `mailto:${typed}` : `https://${typed}`
        restore()
        if (link) link.href = url
        else if (!range || range.collapsed) doc.execCommand('insertHTML', false, `<a href="${escapeHtml(url)}">${escapeHtml(typed)}</a>`)
        else doc.execCommand('createLink', false, url)
        editor.command('styleWithCSS', 'true')
      }}
    >
      <input className="input" name="url" aria-label="Web address" placeholder="Web address or email" defaultValue={link?.getAttribute('href') ?? ''} autoComplete="off" spellCheck={false} />
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        {link && <Button size="s" kind="quiet" onClick={() => { close(); link.replaceWith(...link.childNodes); editor.command('styleWithCSS', 'true') }}>Remove link</Button>}
        <Button size="s" kind="main" type="submit">{link ? 'Save' : 'Add link'}</Button>
      </div>
    </form>
  ), { label: 'Link' })
}

export const COLORS = ['#1d1d1f', '#5b5e66', '#8d9099', '#ffffff', '#c62828', '#e8590c', '#f2b705', '#2e7d32', '#00796b', '#1565c0', '#4527a0', '#ad1457']
const LIGHTS = ['transparent', '#fff3b0', '#ffd9c7', '#ffd1dc', '#d8f3dc', '#cdefff', '#e4dcff', '#e9e9eb']

export const colorMenu = (anchor: Element, label: string, colors: string[], choose: (color: string) => void) =>
  openMenu(anchor, (close) => (
    <div className="swatches">
      {colors.map((c) => <button key={c} type="button" aria-label={c} style={{ background: c }} data-none={c === 'transparent'} onClick={() => { close(); choose(c) }} />)}
    </div>
  ), { label })

export function EditorTools({ editor, marks, children, short }: { editor: { current: Editor | null }; marks: Marks; children?: ReactNode; short?: boolean }) {
  const run = (name: string, value?: string) => () => editor.current?.command(name, value)
  const swatches = (label: string, colors: string[], command: string) => (e: { currentTarget: Element }) => colorMenu(e.currentTarget, label, colors, (c) => editor.current?.command(command, c))
  const picture = async () => {
    const files = await pickFiles({ accept: 'image/png,image/jpeg,image/gif,image/webp', multiple: true })
    if (files.length) await editor.current?.addPictures(files)
  }
  const link = () => {
    const frame = editor.current?.doc()?.defaultView?.frameElement as HTMLIFrameElement | null
    if (editor.current && frame) void editLink(editor.current, frame)
  }
  const Align = marks.justifyCenter ? TextAlignCenterIcon : marks.justifyRight ? TextAlignRightIcon : TextAlignLeftIcon
  return (
    // Pressing a tool must not take the cursor out of the text.
    <div className="compose-tools" role="toolbar" aria-label="Formatting" onMouseDown={(e) => !(e.target as Element).closest('select') && e.preventDefault()}>
      {children}
      <IconButton label="Bold" keys="Ctrl B" on={marks.bold} onClick={run('bold')}><TextBIcon size={18} weight="bold" /></IconButton>
      <IconButton label="Italic" keys="Ctrl I" on={marks.italic} onClick={run('italic')}><TextItalicIcon size={18} /></IconButton>
      <IconButton label="Underline" keys="Ctrl U" on={marks.underline} onClick={run('underline')}><TextUnderlineIcon size={18} /></IconButton>
      {!short && <IconButton label="Strikethrough" on={marks.strikeThrough} onClick={run('strikeThrough')}><TextStrikethroughIcon size={18} /></IconButton>}
      <SmallSelect label="Text size" value={['2', '3', '4', '6'].includes(marks.size) ? marks.size : '3'} onChange={(v) => editor.current?.command('fontSize', v)} options={[{ value: '2', label: 'Small' }, { value: '3', label: 'Normal' }, { value: '4', label: 'Large' }, { value: '6', label: 'Huge' }]} style={{ width: 'auto', backgroundColor: 'transparent', boxShadow: 'none' }} />
      <IconButton label="Text color" onClick={swatches('Text color', COLORS, 'foreColor')}><PaintBucketIcon size={18} /></IconButton>
      {!short && <IconButton label="Highlight" onClick={swatches('Highlight', LIGHTS, 'hiliteColor')}><HighlighterIcon size={18} /></IconButton>}
      <IconButton label="Bulleted list" on={marks.insertUnorderedList} onClick={run('insertUnorderedList')}><ListBulletsIcon size={18} /></IconButton>
      <IconButton label="Numbered list" on={marks.insertOrderedList} onClick={run('insertOrderedList')}><ListNumbersIcon size={18} /></IconButton>
      <IconButton
        label="Alignment" aria-haspopup="menu"
        onClick={(e) => openMenu(e.currentTarget, [
          { label: 'Left', icon: <TextAlignLeftIcon size={18} />, checked: !marks.justifyCenter && !marks.justifyRight, onSelect: run('justifyLeft') },
          { label: 'Center', icon: <TextAlignCenterIcon size={18} />, checked: marks.justifyCenter, onSelect: run('justifyCenter') },
          { label: 'Right', icon: <TextAlignRightIcon size={18} />, checked: marks.justifyRight, onSelect: run('justifyRight') },
        ], { label: 'Alignment' })}
      >
        <Align size={18} />
      </IconButton>
      <IconButton label="Link" keys="Ctrl K" on={Boolean(marks.link)} onClick={link}><LinkIcon size={18} /></IconButton>
      <IconButton label="Picture in the text" onClick={() => void picture()}><ImageIcon size={18} /></IconButton>
      <IconButton label="Clear formatting" onClick={run('removeFormat')}><EraserIcon size={18} /></IconButton>
      {!short && <IconButton label="Undo" keys="Ctrl Z" onClick={run('undo')}><ArrowCounterClockwiseIcon size={18} /></IconButton>}
      {!short && <IconButton label="Redo" keys="Ctrl Shift Z" onClick={run('redo')}><ArrowClockwiseIcon size={18} /></IconButton>}
    </div>
  )
}
export { NO_MARKS }
