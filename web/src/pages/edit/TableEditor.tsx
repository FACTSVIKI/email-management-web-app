import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import { ArrowDownIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, SortAscendingIcon, SortDescendingIcon, TrashIcon } from '@phosphor-icons/react'
import { parseCsv, writeCsv, type Csv } from '@/lib/csv'
import { count, extensionOf, plural } from '@/lib/format'
import { Button, Loading, openMenu, Problem } from '@/ui'
import type { EditorProps } from './Edit'
import { Frame, readText, useHistory } from './Frame'

const ROW = 36
const MARGIN = 56
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
/** A, B, … Z, AA, as in every spreadsheet. */
const letters = (n: number): string => (n < 26 ? '' : letters(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + (n % 26))
/** Reads "1,200.50", "1.200,50 €" and "35%" as numbers. */
export function numberOf(text: string): number | null {
  const t = text.trim().replace(/[\s\u00a0€$£₹%]/g, '')
  if (!/^[+-]?[\d.,]*\d[\d.,]*$/.test(t)) return null
  const comma = t.lastIndexOf(','), dot = t.lastIndexOf('.')
  const decimal = comma > dot ? (/,\d{3}$/.test(t) && dot < 0 && t.split(',').length > 1 && !/^[+-]?0,/.test(t) ? '.' : ',') : '.'
  const n = Number(decimal === ',' ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}
interface Cell { r: number; c: number }

export default function TableEditor(props: EditorProps) {
  const [csv, setCsv] = useState<Csv | null>(null)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => void readText(props.url).then(({ text, bom, newline }) => {
    const read = parseCsv(text, extensionOf(props.file.name) === 'tsv')
    const width = Math.max(1, ...read.rows.map((r) => r.length))
    const rows = read.rows.map((r) => (r.length < width ? [...r, ...Array<string>(width - r.length).fill('')] : r))
    setCsv({ ...read, bom, newline: newline as Csv['newline'], rows: rows.length ? rows : [Array<string>(3).fill('')] })
  }, setError), [props.url, props.file.name])
  if (error) return <div className="splash"><Problem error={error} /></div>
  return csv ? <Grid {...props} csv={csv} /> : <Loading />
}

function Grid({ file, leave, csv }: EditorProps & { csv: Csv }) {
  const history = useHistory(csv.rows)
  const rows = history.now
  const width = rows[0]!.length
  const [at, setAt] = useState<Cell>({ r: Math.min(1, rows.length - 1), c: 0 })
  const [to, setTo] = useState<Cell>(at)
  const [text, setText] = useState<string | null>(null)
  const [view, setView] = useState({ top: 0, height: 600 })
  const scroller = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const range = { r1: Math.min(at.r, to.r), r2: Math.max(at.r, to.r), c1: Math.min(at.c, to.c), c2: Math.max(at.c, to.c) }
  const [own, setOwn] = useState<Record<number, number>>({})
  const widths = useMemo(() => Array.from({ length: width }, (_, c) => {
    let longest = 6
    for (let r = 0; r < Math.min(rows.length, 300); r++) longest = Math.max(longest, rows[r]![c]!.length)
    return Math.min(340, Math.max(96, longest * 8.4 + 26))
  }), [csv, width])
  const size = (c: number) => own[c] ?? widths[c] ?? 120
  const lefts = Array.from({ length: width + 1 }, (_, c) => { let x = MARGIN; for (let i = 0; i < c; i++) x += size(i); return x })

  useLayoutEffect(() => {
    const el = scroller.current!
    const measure = () => setView({ top: el.scrollTop, height: el.clientHeight })
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    el.addEventListener('scroll', measure, { passive: true })
    grid.current!.focus({ preventScroll: true })
    return () => { watch.disconnect(); el.removeEventListener('scroll', measure) }
  }, [])

  const reveal = ({ r, c }: Cell) => {
    const el = scroller.current!
    const top = (r + 1) * ROW
    if (top < el.scrollTop + ROW) el.scrollTop = top - ROW
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight + 14
    if (lefts[c]! < el.scrollLeft + MARGIN) el.scrollLeft = lefts[c]! - MARGIN
    else if (lefts[c + 1]! > el.scrollLeft + el.clientWidth) el.scrollLeft = lefts[c + 1]! - el.clientWidth + 14
  }
  const go = (r: number, c: number, extend = false) => {
    const next = { r: Math.min(rows.length - 1, Math.max(0, r)), c: Math.min(width - 1, Math.max(0, c)) }
    if (!extend) setAt(next)
    setTo(next)
    reveal(next)
  }
  const put = (r0: number, c0: number, values: string[][]) => {
    const height = Math.max(rows.length, r0 + values.length)
    const wide = Math.max(width, c0 + Math.max(...values.map((v) => v.length)))
    history.push(Array.from({ length: height }, (_, r) => {
      const old = rows[r] ?? []
      const row = old.length === wide ? old : [...old, ...Array<string>(wide - old.length).fill('')]
      const line = values[r - r0]
      return line ? row.map((v, c) => line[c - c0] ?? v) : row
    }))
  }
  const finish = () => {
    if (text === null) return
    if (text !== rows[at.r]![at.c]) put(at.r, at.c, [[text]])
    setText(null)
    grid.current!.focus({ preventScroll: true })
  }
  const clear = () => history.push(rows.map((row, r) => (r < range.r1 || r > range.r2 ? row : row.map((v, c) => (c < range.c1 || c > range.c2 ? v : '')))))
  const addRow = (r: number) => { history.push([...rows.slice(0, r), Array<string>(width).fill(''), ...rows.slice(r)]); setAt({ r, c: at.c }); setTo({ r, c: at.c }) }
  const addColumn = (c: number) => { history.push(rows.map((row) => [...row.slice(0, c), '', ...row.slice(c)])); setAt({ r: at.r, c }); setTo({ r: at.r, c }) }
  const dropRows = () => { const left = rows.filter((_, r) => r < range.r1 || r > range.r2); history.push(left.length ? left : [Array<string>(width).fill('')]); const r = Math.min(range.r1, Math.max(0, left.length - 1)); setAt({ r, c: at.c }); setTo({ r, c: at.c }) }
  const dropColumns = () => { const left = rows.map((row) => row.filter((_, c) => c < range.c1 || c > range.c2)); history.push(left[0]!.length ? left : rows.map(() => [''])); const c = Math.min(range.c1, Math.max(0, left[0]!.length - 1)); setAt({ r: at.r, c }); setTo({ r: at.r, c }) }
  /** The first row holds the titles and stays on top. Empty cells go last either way. */
  const sort = (c: number, down: boolean) => {
    const [head, ...body] = rows
    const by = body.map((row) => ({ row, n: numberOf(row[c]!), t: row[c]! }))
    by.sort((a, b) => (!a.t.trim() || !b.t.trim() ? Number(!a.t.trim()) - Number(!b.t.trim()) : (a.n !== null && b.n !== null ? a.n - b.n : collator.compare(a.t, b.t)) * (down ? -1 : 1)))
    history.push([head!, ...by.map((x) => x.row)])
  }
  const keys = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey
    const step = (dr: number, dc: number, extend = e.shiftKey) => {
      e.preventDefault()
      const from = extend ? to : at
      if (mod && dr) return go(dr > 0 ? rows.length - 1 : 0, from.c, extend)
      if (mod && dc) return go(from.r, dc > 0 ? width - 1 : 0, extend)
      go(from.r + dr, from.c + dc, extend)
    }
    if (text !== null) {
      if (e.key === 'Enter' && !e.altKey) { e.preventDefault(); finish(); go(at.r + (e.shiftKey ? -1 : 1), at.c) }
      else if (e.key === 'Tab') { e.preventDefault(); finish(); go(at.r, at.c + (e.shiftKey ? -1 : 1)) }
      else if (e.key === 'Escape') { e.preventDefault(); setText(null); grid.current!.focus({ preventScroll: true }) }
      return
    }
    switch (e.key) {
      case 'ArrowDown': return step(1, 0)
      case 'ArrowUp': return step(-1, 0)
      case 'ArrowLeft': return step(0, -1)
      case 'ArrowRight': return step(0, 1)
      case 'PageDown': return step(Math.floor(view.height / ROW) - 2, 0)
      case 'PageUp': return step(2 - Math.floor(view.height / ROW), 0)
      case 'Home': e.preventDefault(); return go(mod ? 0 : at.r, 0, e.shiftKey)
      case 'End': e.preventDefault(); return go(mod ? rows.length - 1 : at.r, width - 1, e.shiftKey)
      case 'Tab': if (e.shiftKey ? at.c > 0 || at.r > 0 : at.c < width - 1 || at.r < rows.length - 1) { const n = at.r * width + at.c + (e.shiftKey ? -1 : 1); e.preventDefault(); go(Math.floor(n / width), n % width) } return
      case 'Enter': case 'F2': e.preventDefault(); return setText(rows[at.r]![at.c]!)
      case 'Delete': case 'Backspace': e.preventDefault(); return clear()
      case 'Escape': return setTo(at)
    }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); setAt({ r: 0, c: 0 }); return setTo({ r: rows.length - 1, c: width - 1 }) }
    if (e.key.length === 1 && !mod && !e.altKey) { e.preventDefault(); setText(e.key) }
  }
  const copy = (e: ClipboardEvent, cut = false) => {
    if (text !== null) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', writeCsv({ rows: rows.slice(range.r1, range.r2 + 1).map((r) => r.slice(range.c1, range.c2 + 1)), separator: '\t', newline: '\n', bom: false }).replace(/\n$/, ''))
    if (cut) clear()
  }
  const paste = (e: ClipboardEvent) => {
    if (text !== null) return
    e.preventDefault()
    const values = parseCsv(e.clipboardData.getData('text/plain'), true).rows
    if (!values.length) return
    put(range.r1, range.c1, values)
    setAt({ r: range.r1, c: range.c1 })
    setTo({ r: range.r1 + values.length - 1, c: range.c1 + Math.max(...values.map((v) => v.length)) - 1 })
  }
  const dragging = useRef(false)
  const cellAt = (e: { target: EventTarget | null }) => {
    const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-r]')
    return el ? { r: Number(el.dataset.r), c: Number(el.dataset.c) } : null
  }
  const press = (e: PointerEvent) => {
    const cell = cellAt(e)
    if (!cell || e.button !== 0 || (e.target as HTMLElement).tagName === 'INPUT') return
    finish()
    if (e.shiftKey) return setTo(cell)
    // A second tap on the same cell opens it, which also works without a keyboard.
    if (cell.r === at.r && cell.c === at.c && range.r1 === range.r2 && range.c1 === range.c2 && e.pointerType === 'touch') return setText(rows[at.r]![at.c]!)
    setAt(cell)
    setTo(cell)
    dragging.current = e.pointerType === 'mouse'
  }
  const menu = (e: MouseEvent, only?: 'row' | 'column') => {
    e.preventDefault()
    const cell = cellAt(e)
    const r = cell && only !== 'column' ? cell.r : at.r, c = cell && only !== 'row' ? cell.c : at.c
    const inside = r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2
    if (cell && !inside && !only) { setAt({ r, c }); setTo({ r, c }) }
    const tall = inside ? range.r2 - range.r1 + 1 : 1, wide = inside ? range.c2 - range.c1 + 1 : 1
    openMenu({ x: e.clientX, y: e.clientY }, [
      ...(only !== 'row' ? [{ label: 'Sort A to Z', icon: <SortAscendingIcon size={18} />, onSelect: () => sort(c, false) }, { label: 'Sort Z to A', icon: <SortDescendingIcon size={18} />, onSelect: () => sort(c, true) }, 'line' as const, { label: 'Insert column before', icon: <ArrowLeftIcon size={18} />, onSelect: () => addColumn(c) }, { label: 'Insert column after', icon: <ArrowRightIcon size={18} />, onSelect: () => addColumn(c + 1) }, { label: wide > 1 ? `Delete ${wide} columns` : 'Delete column', icon: <TrashIcon size={18} />, danger: true, onSelect: dropColumns }] : []),
      !only && 'line',
      ...(only !== 'column' ? [{ label: 'Insert row above', icon: <ArrowUpIcon size={18} />, onSelect: () => addRow(r) }, { label: 'Insert row below', icon: <ArrowDownIcon size={18} />, onSelect: () => addRow(r + 1) }, { label: tall > 1 ? `Delete ${tall} rows` : 'Delete row', icon: <TrashIcon size={18} />, danger: true, onSelect: dropRows }] : []),
    ], { label: 'Table' })
  }
  const resize = (c: number) => (e: PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    const from = e.clientX, start = size(c)
    const move = (m: globalThis.PointerEvent) => setOwn((o) => ({ ...o, [c]: Math.max(44, start + m.clientX - from) }))
    const stop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', stop) }
    addEventListener('pointermove', move)
    addEventListener('pointerup', stop)
  }

  const from = Math.max(0, Math.floor(view.top / ROW) - 6)
  const until = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW) + 6)
  const several = range.r1 !== range.r2 || range.c1 !== range.c2
  const sum = useMemo(() => {
    if (!several) return null
    let total = 0, numbers = 0, filled = 0
    for (let r = range.r1; r <= range.r2; r++) for (let c = range.c1; c <= range.c2; c++) {
      const v = rows[r]?.[c] ?? ''
      if (v) filled++
      const n = numberOf(v)
      if (n !== null) { total += n; numbers++ }
    }
    return { total, numbers, filled }
  }, [rows, range.r1, range.r2, range.c1, range.c2, several])
  const nice = (n: number) => count(Math.round(n * 1e6) / 1e6)
  const cell = (r: number, c: number) => {
    const value = rows[r]![c]!
    const active = at.r === r && at.c === c
    const chosen = r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2
    return (
      <div key={c} id={`cell-${r}-${c}`} className="cell" role="gridcell" aria-selected={chosen} data-r={r} data-c={c} data-active={active} data-chosen={chosen && several} data-number={r > 0 && numberOf(value) !== null} style={{ width: size(c) }} onDoubleClick={() => setText(value)}>
        {active && text !== null ? <input autoFocus aria-label={`${letters(c)}${r + 1}`} value={text} onChange={(e) => setText(e.target.value)} onBlur={finish} /> : value}
      </div>
    )
  }
  return (
    <Frame file={file} leave={leave} version={text !== null && text !== rows[at.r]![at.c] ? text + at.r : rows} undo={history} make={async () => {
      const final = text === null ? rows : rows.map((row, r) => (r === at.r ? row.map((v, c) => (c === at.c ? text : v)) : row))
      return { blob: new Blob([writeCsv({ ...csv, rows: final })], { type: csv.separator === '\t' ? 'text/tab-separated-values' : 'text/csv' }) }
    }}>
      <div ref={scroller} className="sheet scroll">
        <div
          ref={grid} role="grid" aria-label={file.name} aria-rowcount={rows.length} aria-colcount={width} aria-activedescendant={`cell-${at.r}-${at.c}`} tabIndex={0} className="grid" style={{ width: lefts[width], height: (rows.length + 1) * ROW }}
          onKeyDown={keys} onCopy={copy} onCut={(e) => copy(e, true)} onPaste={paste} onPointerDown={press} onPointerMove={(e) => { if (!dragging.current) return; const c = cellAt(e); if (c && (c.r !== to.r || c.c !== to.c)) setTo(c) }} onPointerUp={() => { dragging.current = false }} onContextMenu={menu}
        >
          <div className="grid-top" role="row">
            <button type="button" tabIndex={-1} aria-label="Select everything" style={{ width: MARGIN }} onClick={() => { setAt({ r: 0, c: 0 }); setTo({ r: rows.length - 1, c: width - 1 }); grid.current!.focus() }} />
            {Array.from({ length: width }, (_, c) => (
              <button
                key={c} type="button" tabIndex={-1} role="columnheader" data-on={c >= range.c1 && c <= range.c2} style={{ width: size(c) }} data-r={at.r} data-c={c}
                onClick={(e) => { setAt({ r: 0, c: e.shiftKey ? at.c : c }); setTo({ r: rows.length - 1, c }); grid.current!.focus() }} onContextMenu={(e) => { e.stopPropagation(); menu(e, 'column') }} onPointerDown={(e) => e.stopPropagation()}
              >
                {letters(c)}<i onPointerDown={resize(c)} />
              </button>
            ))}
          </div>
          {Array.from({ length: Math.max(0, until - from) }, (_, i) => {
            const r = from + i
            return (
              <div key={r} className="grid-row" role="row" data-head={r === 0} style={{ top: (r + 1) * ROW }}>
                <button type="button" tabIndex={-1} role="rowheader" data-on={r >= range.r1 && r <= range.r2} style={{ width: MARGIN }} data-r={r} data-c={at.c} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { setAt({ r: e.shiftKey ? at.r : r, c: 0 }); setTo({ r, c: width - 1 }); grid.current!.focus() }} onContextMenu={(e) => { e.stopPropagation(); menu(e, 'row') }}>{r + 1}</button>
                {Array.from({ length: width }, (_, c) => cell(r, c))}
              </div>
            )
          })}
        </div>
      </div>
      <footer className="sheet-foot">
        <Button size="s" kind="quiet" onClick={() => { addRow(rows.length); reveal({ r: rows.length, c: at.c }) }}>Add row</Button>
        <Button size="s" kind="quiet" onClick={() => addColumn(width)}>Add column</Button>
        <span className="grow" />
        <span className="faint small num cut" role="status">
          {sum ? (sum.numbers ? `Sum ${nice(sum.total)}, average ${nice(sum.total / sum.numbers)}, ${plural(sum.filled, 'cell')} filled` : `${plural(sum.filled, 'cell')} filled`) : `${plural(rows.length - 1, 'row')}, ${plural(width, 'column')}`}
        </span>
      </footer>
    </Frame>
  )
}
