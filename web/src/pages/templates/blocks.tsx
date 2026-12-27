import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowDownIcon, ArrowUpIcon, CodeIcon, ColumnsIcon, CopyIcon, CursorClickIcon, ImageIcon, LinkSimpleIcon, ListDashesIcon, MinusIcon, PlusIcon, SquareSplitVerticalIcon, TextAlignCenterIcon, TextAlignLeftIcon, TextAlignRightIcon, TextHIcon, TextTIcon, TrashIcon, XIcon,
  type Icon,
} from '@phosphor-icons/react'
import { column, FONTS, MOST, newBlock, type Align, type Block, type BlockType, type Column, type Design, type FontKey, type Row } from '@shared/blocks'
import { escapeHtml } from '@/lib/format'
import { AreaField, Button, ColorField, IconButton, once, Segments, SelectField, Slider, SwitchRow, TextField } from '@/ui'
import { choosePicture } from '@/parts/choosePicture'

export const BLOCKS: Record<BlockType, { label: string; Mark: Icon }> = {
  heading: { label: 'Heading', Mark: TextHIcon }, text: { label: 'Text', Mark: TextTIcon }, image: { label: 'Picture', Mark: ImageIcon }, button: { label: 'Button', Mark: CursorClickIcon }, columns: { label: 'Columns', Mark: ColumnsIcon },
  list: { label: 'List', Mark: ListDashesIcon }, divider: { label: 'Line', Mark: MinusIcon }, spacer: { label: 'Space', Mark: SquareSplitVerticalIcon }, social: { label: 'Links', Mark: LinkSimpleIcon }, html: { label: 'HTML', Mark: CodeIcon },
}

export const plain = (html: string) => new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, ' '), 'text/html').body.textContent?.replace(/\s+/g, ' ').trim() ?? ''
export function summaryOf(b: Block): string {
  const name = BLOCKS[b.type].label
  switch (b.type) {
    case 'heading': case 'text': return plain(b.html) || name
    case 'button': return b.label || name
    case 'image': return b.alt || name
    case 'columns': return plain(b.columns.map((c) => c.heading || c.html).join(', ')) || name
    case 'list': return b.rows.map((r) => plain(r.title)).filter(Boolean).join(', ') || name
    case 'social': return b.links.map((l) => l.network).join(', ') || name
    default: return name
  }
}

/** Groups of blocks that are often needed together. */
export const SECTIONS: { label: string; make: (design: Design) => Block[] }[] = [
  { label: 'Opening', make: (d) => [newBlock('heading', { html: 'What this is about', size: 40, padTop: 40, padBottom: 14 }), newBlock('text', { html: 'Say the most important thing first, in one or two sentences.', size: 17, padTop: 0, padBottom: 20 }), newBlock('button', { label: 'Take a look', fill: d.text, ink: d.body, padTop: 0, padBottom: 36 })] },
  { label: 'Two products', make: () => [newBlock('columns', { padTop: 28, padBottom: 28, columns: ['First product', 'Second product'].map((heading) => ({ ...column(), heading, html: 'What makes it worth having.<br><b>{{price}}</b>', label: 'See it' })) })] },
  { label: 'Order summary', make: () => [newBlock('heading', { html: 'Order {{order_number}}', size: 22, padTop: 28, padBottom: 4 }), newBlock('list', { rows: [{ title: 'Item', detail: 'Size or color', value: '24.00', strong: false }, { title: 'Delivery', detail: '', value: '4.00', strong: false }, { title: 'Total', detail: '', value: '28.00', strong: true }] })] },
  { label: 'Ending', make: (d) => [newBlock('divider', { padTop: 24, padBottom: 12 }), newBlock('social', { padBottom: 4 }), newBlock('text', { html: '{{company}}, {{address}}<br><a href="{{unsubscribe_link}}" style="color:inherit">Unsubscribe</a>', size: 13, color: d.text, padTop: 4, padBottom: 32 })] },
]

type Set<B extends Block = Block> = (values: Partial<B>, label?: string) => void

const ALIGN = [
  { value: 'left' as const, label: '', icon: <TextAlignLeftIcon size={18} aria-label="Left" /> },
  { value: 'center' as const, label: '', icon: <TextAlignCenterIcon size={18} aria-label="Center" /> },
  { value: 'right' as const, label: '', icon: <TextAlignRightIcon size={18} aria-label="Right" /> },
]
const Choice = ({ label, children }: { label: string; children: ReactNode }) => <div className="field"><span className="label">{label}</span><div>{children}</div></div>
const AlignChoice = ({ value, onChange }: { value: Align; onChange: (value: Align) => void }) => <Choice label="Position"><Segments label="Position" value={value} onChange={onChange} options={ALIGN} /></Choice>
const px = (v: number) => `${v} px`

/** Fields for text that is stored as HTML but has no formatting worth keeping apart here. */
function PlainField({ label, html, onChange, placeholder }: { label: string; html: string; onChange: (html: string) => void; placeholder?: string }) {
  const [text, setText] = useState(() => plain(html))
  // Typing on the page itself changes the text too.
  useEffect(() => { if (escapeHtml(text) !== html) setText(plain(html)) }, [html])
  return <TextField label={label} value={text} placeholder={placeholder} onChange={(v) => { setText(v); onChange(escapeHtml(v)) }} />
}

function Picture({ src, alt, onSrc, onAlt }: { src: string; alt: string; onSrc: (src: string) => void; onAlt: (alt: string) => void }) {
  return (
    <>
      <div className="row">
        {src && !src.startsWith('{{') && <img src={src} alt="" className="mini-picture" />}
        <Button size="s" icon={<ImageIcon size={17} />} onClick={(e) => choosePicture(e.currentTarget, onSrc, src ? () => onSrc('') : undefined)}>{src ? 'Change picture' : 'Choose a picture'}</Button>
      </div>
      {src && <TextField label="Description" value={alt} onChange={onAlt} placeholder="What the picture shows" />}
    </>
  )
}

function Many<T>({ items, onChange, children, add, most, least = 1, name }: { items: T[]; onChange: (items: T[]) => void; children: (item: T, set: (values: Partial<T>) => void) => ReactNode; add: () => T; most: number; least?: number; name: string }) {
  const swap = (i: number, j: number) => { const next = [...items]; [next[i], next[j]] = [next[j]!, next[i]!]; onChange(next) }
  return (
    <div className="many">
      {items.map((item, i) => (
        <div key={i} className="many-item">
          <div className="row">
            <strong className="grow">{name} {i + 1}</strong>
            <IconButton size="s" label="Move up" disabled={i === 0} onClick={once(() => swap(i, i - 1))}><ArrowUpIcon size={16} /></IconButton>
            <IconButton size="s" label="Move down" disabled={i === items.length - 1} onClick={once(() => swap(i, i + 1))}><ArrowDownIcon size={16} /></IconButton>
            <IconButton size="s" label={`Remove ${name.toLowerCase()} ${i + 1}`} disabled={items.length <= least} onClick={once(() => onChange(items.filter((_, x) => x !== i)))}><XIcon size={16} /></IconButton>
          </div>
          {children(item, (values) => onChange(items.map((x, y) => (y === i ? { ...x, ...values } : x))))}
        </div>
      ))}
      {items.length < most && <Button size="s" icon={<PlusIcon size={16} />} onClick={() => onChange([...items, add()])} style={{ alignSelf: 'flex-start' }}>Add {name.toLowerCase()}</Button>}
    </div>
  )
}

/** Everything that can be changed about one block. Its text is written on the page itself. */
export function BlockOptions({ block: b, design, set, settle, tools, editHtml }: { block: Block; design: Design; set: (values: Record<string, unknown>, label?: string) => void; settle: () => void; tools: (lists: boolean) => ReactNode; editHtml: () => void }) {
  const change = set as Set<never>
  const text = b.type === 'heading' || b.type === 'text' || b.type === 'columns' || b.type === 'list'
  const slide = (key: string, label: string, min: number, max: number, show = px, step = 1) => <Slider label={label} min={min} max={max} step={step} value={(b as never)[key]} show={show} onChange={(v) => set({ [key]: v }, key)} onDone={settle} />
  return (
    <>
      {text && tools(b.type !== 'heading' && b.type !== 'list')}
      {b.type === 'heading' && (
        <>
          {slide('size', 'Size', 14, 96)}
          <Choice label="Weight"><Segments label="Weight" value={String(b.weight)} onChange={(v) => set({ weight: Number(v) })} options={[{ value: '400', label: 'Light' }, { value: '600', label: 'Medium' }, { value: '700', label: 'Bold' }, { value: '800', label: 'Heavy' }]} /></Choice>
          <AlignChoice value={b.align} onChange={(align) => set({ align })} />
          <SelectField label="Font" value={b.font} onChange={(font) => set({ font })} options={[{ value: '', label: `Same as the message (${FONTS[design.font].label})` }, ...(Object.keys(FONTS) as FontKey[]).map((k) => ({ value: k, label: FONTS[k].label }))]} />
        </>
      )}
      {b.type === 'text' && <>{slide('size', 'Size', 11, 32)}<AlignChoice value={b.align} onChange={(align) => set({ align })} /></>}
      {b.type === 'button' && (
        <>
          <TextField label="Text" value={b.label} onChange={(label) => set({ label }, 'label')} />
          <TextField label="Opens" value={b.url} onChange={(url) => set({ url }, 'url')} placeholder="https://" spellCheck={false} />
          <Choice label="Look"><Segments label="Look" value={b.style} onChange={(style) => set({ style })} options={[{ value: 'solid', label: 'Filled' }, { value: 'outline', label: 'Outline' }]} /></Choice>
          <ColorField label="Button color" value={b.fill} onChange={(fill) => set({ fill }, 'fill')} />
          {b.style === 'solid' && <ColorField label="Text on it" value={b.ink} onChange={(ink) => set({ ink }, 'ink')} />}
          {slide('radius', 'Round corners', 0, 40)}
          <SwitchRow title="As wide as the message" checked={b.full} onChange={(full) => set({ full })} />
          {!b.full && <AlignChoice value={b.align} onChange={(align) => set({ align })} />}
        </>
      )}
      {b.type === 'image' && (
        <>
          <Picture src={b.src} alt={b.alt} onSrc={(src) => set({ src })} onAlt={(alt) => set({ alt }, 'alt')} />
          <TextField label="Opens when clicked" value={b.url} onChange={(url) => set({ url }, 'url')} placeholder="Nothing" spellCheck={false} />
          {slide('width', 'Width', 10, 100, (v) => `${v}%`)}
          {b.width < 100 && <AlignChoice value={b.align} onChange={(align) => set({ align })} />}
          {slide('radius', 'Round corners', 0, 40)}
        </>
      )}
      {b.type === 'columns' && (
        <>
          <Many<Column> name="Column" items={b.columns} most={MOST.columns} onChange={(columns) => set({ columns }, 'columns')} add={() => ({ ...column(), heading: 'Another' })}>
            {(c, one) => (
              <>
                <Picture src={c.src} alt={c.alt} onSrc={(src) => one({ src })} onAlt={(alt) => one({ alt })} />
                <PlainField label="Heading" html={c.heading} onChange={(heading) => one({ heading })} placeholder="None" />
                {!c.html && <Button size="s" kind="quiet" onClick={() => one({ html: 'A few words about it.' })}>Add text</Button>}
                <TextField label="Link" value={c.label} onChange={(label) => one({ label })} placeholder="None" />
                {c.label && <TextField label="Opens" value={c.url} onChange={(url) => one({ url })} placeholder="https://" spellCheck={false} />}
              </>
            )}
          </Many>
          <AlignChoice value={b.align} onChange={(align) => set({ align })} />
          {slide('gap', 'Space between', 0, 60)}
          <ColorField label="Behind each column" value={b.cell} clearable="None" onChange={(cell) => set({ cell }, 'cell')} />
          {(b.cell || b.columns.some((c) => c.src)) && slide('radius', 'Round corners', 0, 40)}
        </>
      )}
      {b.type === 'list' && (
        <>
          <Many<Row> name="Row" items={b.rows} most={MOST.rows} onChange={(rows) => set({ rows }, 'rows')} add={() => ({ title: 'Item', detail: '', value: '', strong: false })}>
            {(r, one) => (
              <>
                <PlainField label="Text" html={r.title} onChange={(title) => one({ title })} />
                <PlainField label="Small text below" html={r.detail} onChange={(detail) => one({ detail })} placeholder="None" />
                <PlainField label="On the right" html={r.value} onChange={(value) => one({ value })} placeholder="None" />
                <SwitchRow title="Bold" checked={r.strong} onChange={(strong) => one({ strong })} />
              </>
            )}
          </Many>
          <SwitchRow title="Lines between rows" checked={b.lines} onChange={(lines) => set({ lines })} />
          {slide('size', 'Text size', 11, 22)}
        </>
      )}
      {b.type === 'divider' && (
        <>
          <Choice label="Style"><Segments label="Style" value={b.style} onChange={(style) => set({ style })} options={[{ value: 'solid', label: 'Line' }, { value: 'dashed', label: 'Dashes' }, { value: 'dotted', label: 'Dots' }]} /></Choice>
          {slide('thickness', 'Thickness', 1, 12)}
          <ColorField label="Color" value={b.line} onChange={(line) => set({ line }, 'line')} />
        </>
      )}
      {b.type === 'spacer' && slide('height', 'Height', 4, 200)}
      {b.type === 'social' && (
        <>
          <Many name="Link" items={b.links} most={MOST.links} onChange={(links) => set({ links }, 'links')} add={() => ({ network: 'Website', url: 'https://' })}>
            {(l, one) => <><TextField label="Text" value={l.network} onChange={(network) => one({ network })} /><TextField label="Opens" value={l.url} onChange={(url) => one({ url })} spellCheck={false} /></>}
          </Many>
          <AlignChoice value={b.align} onChange={(align) => set({ align })} />
          {slide('size', 'Text size', 11, 22)}
        </>
      )}
      {b.type === 'html' && <><p className="dim">Paste a part of a template, a table or anything else that is written in HTML.</p><Button icon={<CodeIcon size={18} />} onClick={editHtml} style={{ alignSelf: 'flex-start' }}>Edit the HTML</Button></>}
      <div className="rule" />
      {b.type !== 'html' && b.type !== 'divider' && b.type !== 'image' && b.type !== 'spacer' && b.type !== 'button' && <ColorField label="Text color" value={b.color} clearable="Same as page" onChange={(color) => change({ color } as never, 'color')} />}
      <ColorField label="Background" value={b.background} clearable="None" onChange={(background) => set({ background }, 'background')} />
      {b.type !== 'spacer' && <>{slide('padTop', 'Space above', 0, 120)}{slide('padBottom', 'Space below', 0, 120)}{slide('padSide', 'Space at the sides', 0, 80)}</>}
    </>
  )
}

export function BlockActions({ first, last, move, copy, remove }: { first: boolean; last: boolean; move: (by: 1 | -1) => void; copy: () => void; remove: () => void }) {
  return (
    <>
      <IconButton size="s" label="Move up" disabled={first} onClick={() => move(-1)}><ArrowUpIcon size={17} /></IconButton>
      <IconButton size="s" label="Move down" disabled={last} onClick={() => move(1)}><ArrowDownIcon size={17} /></IconButton>
      <IconButton size="s" label="Duplicate" onClick={once(copy)}><CopyIcon size={17} /></IconButton>
      <IconButton size="s" label="Delete" onClick={once(remove)}><TrashIcon size={17} /></IconButton>
    </>
  )
}

/** The look of the whole message. */
export function PageOptions({ design, set, settle }: { design: Design; set: (values: Partial<Design>, label?: string) => void; settle: () => void }) {
  const slide = (key: 'width' | 'radius' | 'margin', label: string, min: number, max: number, step = 1) => <Slider label={label} min={min} max={max} step={step} value={design[key]} show={px} onChange={(v) => set({ [key]: v }, key)} onDone={settle} />
  return (
    <>
      <ColorField label="Behind the message" value={design.page} onChange={(page) => set({ page }, 'page')} />
      <ColorField label="Message" value={design.body} onChange={(body) => set({ body }, 'body')} />
      <ColorField label="Text" value={design.text} onChange={(text) => set({ text }, 'text')} />
      <ColorField label="Links" value={design.link} onChange={(link) => set({ link }, 'link')} />
      <SelectField label="Font" value={design.font} onChange={(font) => set({ font: font as FontKey })} options={(Object.keys(FONTS) as FontKey[]).map((k) => ({ value: k, label: FONTS[k].label }))} hint="These work in every mail program." />
      {slide('width', 'Width', 420, 800, 10)}
      {slide('radius', 'Round corners', 0, 40)}
      {slide('margin', 'Space above and below', 0, 100)}
      <AreaField label="Preview text" rows={2} value={design.preheader} onChange={(preheader) => set({ preheader }, 'preheader')} hint="Shown after the subject in most inboxes." />
    </>
  )
}
