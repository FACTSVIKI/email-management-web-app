import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { WarningCircleIcon, XIcon } from '@phosphor-icons/react'
import type { Address } from '@shared/types'
import { api } from '@/lib/api'
import { nameOf } from '@/lib/format'
import { useDebounced } from '@/lib/hooks'
import { isEmail, parsePeople } from '@/lib/people'
import { Avatar } from '@/ui'

interface Props {
  label: string
  value: Address[]
  onChange: (people: Address[]) => void
  /** Text that has been typed but is no address yet; sending waits for it. */
  onRest: (text: string) => void
  autoFocus?: boolean
  children?: ReactNode
}

/** Recipients as small tags. Typing suggests people you wrote to before. */
export function PeopleField({ label, value, onChange, onRest, autoFocus, children }: Props) {
  const [text, setText] = useState('')
  const [focused, setFocused] = useState(false)
  const [at, setAt] = useState(0)
  const [box, setBox] = useState<{ left: number; top: number } | null>(null)
  const line = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const q = useDebounced(text.trim(), 140)
  const { data } = useQuery({ queryKey: ['recipients', q], queryFn: ({ signal }) => api.get<Address[]>('/mail/recipients', { q }, signal), enabled: q.length > 0 && focused, staleTime: 30_000, placeholderData: (before) => before })
  const known = new Set(value.map((p) => p.email))
  const found = text.trim() && focused ? (data ?? []).filter((p) => !known.has(p.email)) : []
  const open = found.length > 0

  useEffect(() => setAt(0), [q])
  useEffect(() => onRest(text.trim()), [text]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!open) return
    const r = input.current!.getBoundingClientRect()
    setBox({ left: Math.max(8, Math.min(r.left - 8, innerWidth - 390)), top: r.bottom + 5 })
  }, [open, value.length, text])

  const add = (people: Address[], rest = '') => {
    const seen = new Set(known)
    onChange([...value, ...people.filter((p) => !seen.has(p.email) && seen.add(p.email))])
    setText(rest)
  }
  const commit = () => {
    const { people, rest } = parsePeople(text)
    if (people.length) add(people, rest)
    return people.length > 0
  }
  const remove = (email: string) => {
    onChange(value.filter((p) => p.email !== email))
    input.current?.focus()
  }
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      setAt((at + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length)
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      e.stopPropagation()
      setFocused(false)
    } else if (e.key === 'Enter' || (e.key === 'Tab' && text.trim() && !e.shiftKey)) {
      if (isEmail(text)) commit()
      else if (open) add([found[at]!])
      else if (!commit() && e.key === 'Tab') return
      e.preventDefault()
    } else if ((e.key === ',' || e.key === ';' || e.key === ' ') && isEmail(text)) {
      e.preventDefault()
      commit()
    } else if (e.key === 'Backspace' && !text && value.length) {
      e.preventDefault()
      ;[...line.current!.querySelectorAll<HTMLElement>('.person')].at(-1)?.focus()
    }
  }
  const type = (now: string) => {
    setFocused(true)
    // Phone keyboards don't say which key was pressed, and some tools fill the field at once: the text itself has to do.
    const typed = /[,;\s]$/.test(now) ? parsePeople(now) : null
    if (typed?.people.length) add(typed.people, typed.rest)
    else setText(now)
  }
  const paste = (e: ClipboardEvent) => {
    const { people, rest } = parsePeople(text + e.clipboardData.getData('text'))
    if (!people.length) return
    e.preventDefault()
    add(people, rest)
  }
  return (
    <div className="compose-line" onClick={(e) => e.target === e.currentTarget && input.current?.focus()}>
      <span className="faint">{label}</span>
      <div className="people" ref={line} onClick={(e) => e.target === e.currentTarget && input.current?.focus()}>
        {value.map((p) => (
          <span
            key={p.email} className="person" tabIndex={-1} data-tip={p.name ? p.email : undefined}
            onKeyDown={(e) => { if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); remove(p.email) } }}
          >
            <span className="cut">{nameOf(p)}</span>
            <button type="button" aria-label={`Remove ${nameOf(p)}`} tabIndex={-1} onClick={() => remove(p.email)}><XIcon size={13} weight="bold" /></button>
          </span>
        ))}
        <input
          ref={input} value={text} aria-label={label} autoComplete="off" autoCapitalize="none" spellCheck={false} inputMode="email" autoFocus={autoFocus} role="combobox" aria-expanded={open} aria-autocomplete="list"
          onChange={(e) => type(e.target.value)} onKeyDown={keys} onPaste={paste} onFocus={() => setFocused(true)}
          onBlur={() => { setFocused(false); commit() }}
        />
        {text.trim() && !focused && <span className="row small" style={{ color: 'var(--bad)', gap: 4 }}><WarningCircleIcon size={15} weight="fill" />Not a full address</span>}
      </div>
      {children}
      {open && box && createPortal(
        <div className="suggest glass glass-high" role="listbox" style={box} onMouseDown={(e) => e.preventDefault()}>
          {found.map((p, i) => (
            <button key={p.email} type="button" role="option" aria-selected={i === at} className="menu-item" style={i === at ? { background: 'var(--fill-2)' } : undefined} onPointerMove={() => setAt(i)} onClick={() => add([p])}>
              <Avatar name={p.name || p.email} size={30} />
              <span className="col">
                <span className="cut">{p.name || p.email}</span>
                {p.name && <span className="cut faint small">{p.email}</span>}
              </span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  )
}
