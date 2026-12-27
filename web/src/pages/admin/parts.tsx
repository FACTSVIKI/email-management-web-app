import { useId, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CaretLeftIcon, CaretRightIcon, CheckIcon, CopyIcon, MagnifyingGlassIcon, UsersIcon, WarningCircleIcon, XIcon } from '@phosphor-icons/react'
import type { Account, AdminUser, Paged, UserStatus } from '@shared/types'
import type { List } from '@/lib/admin'
import { api } from '@/lib/api'
import { copyText } from '@/lib/files'
import { count } from '@/lib/format'
import { useDebounced } from '@/lib/hooks'
import { Avatar, Button, Field, IconButton, SmallSelect, Tag, toast, type Choice } from '@/ui'

export const STATUS: Record<UserStatus, { label: string; tone: 'good' | 'warn' | 'bad' }> = {
  active: { label: 'Active', tone: 'good' },
  pending: { label: 'Waiting', tone: 'warn' },
  suspended: { label: 'Suspended', tone: 'bad' },
}
export function StatusTag({ status }: { status: UserStatus }) {
  const { label, tone } = STATUS[status]
  return <Tag tone={tone} icon={status === 'active' ? <CheckIcon size={14} weight="bold" /> : <WarningCircleIcon size={15} weight="fill" />}>{label}</Tag>
}
export const HealthTag = ({ account }: { account: Pick<Account, 'status' | 'statusMessage'> }) =>
  account.status === 'ok' ? <Tag tone="good" icon={<CheckIcon size={14} weight="bold" />}>Working</Tag> : <span data-tip={account.statusMessage ?? undefined}><Tag tone="bad" icon={<WarningCircleIcon size={15} weight="fill" />}>{account.status === 'auth_error' ? 'Sign-in failed' : 'Not reachable'}</Tag></span>

/** The search box and filters above a list. */
export function Tools<T>({ list, placeholder, filters = [], children }: { list: List<T>; placeholder: string; filters?: { name: string; label: string; options: readonly Choice[] }[]; children?: ReactNode }) {
  return (
    <div className="files-tools admin-tools">
      <div className="with-icon grow">
        <MagnifyingGlassIcon size={18} />
        <input className="input" data-search placeholder={placeholder} aria-label={placeholder} value={list.typed} onChange={(e) => list.setTyped(e.target.value)} />
      </div>
      {filters.length > 0 && <div className="row">{filters.map((f) => <SmallSelect key={f.name} label={f.label} options={f.options} value={list.values[f.name] ?? ''} onChange={(value) => list.set({ [f.name]: value })} />)}</div>}
      {children}
    </div>
  )
}

export function Pager<T>({ list, size = 50 }: { list: List<T>; size?: number }) {
  const { data, page } = list
  if (!data?.total) return null
  const from = (data.page - 1) * size + 1
  return (
    <footer className="pager">
      <span className="faint small num">{data.pages > 1 ? `${count(from)} to ${count(Math.min(data.total, from + data.items.length - 1))} of ${count(data.total)}` : `${count(data.total)} in total`}</span>
      {data.pages > 1 && (
        <span className="row">
          <IconButton size="s" label="Previous page" disabled={page <= 1} onClick={() => list.set({ page: page - 1 > 1 ? page - 1 : '' })}><CaretLeftIcon size={18} /></IconButton>
          <IconButton size="s" label="Next page" disabled={page >= data.pages} onClick={() => list.set({ page: page + 1 })}><CaretRightIcon size={18} /></IconButton>
        </span>
      )}
    </footer>
  )
}

/** Something that is shown this one time, such as a password that was just made up. */
export function Once({ label, value, hint }: { label: string; value: string; hint?: ReactNode }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="field">
      <span className="label">{label}</span>
      <div className="once">
        <output className="grow">{value}</output>
        <Button size="s" icon={copied ? <CheckIcon size={16} weight="bold" /> : <CopyIcon size={16} />} onClick={() => void copyText(value).then((ok) => (ok ? setCopied(true) : toast('Copying didn’t work. Select the text and copy it yourself.', { tone: 'bad' })))}>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
      {hint && <span className="hint">{hint}</span>}
    </div>
  )
}

export type Person = Pick<AdminUser, 'id' | 'name' | 'email' | 'avatar'>
export const ALL = 'all'

/** Finds a user by name or address. With `everyone`, all of them can be picked at once. */
export function PersonField({ label, value, onChange, error, everyone }: { label: string; value: Person | typeof ALL | null; onChange: (value: Person | typeof ALL | null) => void; error?: string; everyone?: boolean }) {
  const [text, setText] = useState('')
  const q = useDebounced(text.trim(), 200)
  const { data } = useQuery({ queryKey: ['admin', 'people', q], queryFn: () => api.get<Paged<AdminUser>>('/admin/users', { q, sort: q ? 'name' : 'newest' }), enabled: value === null })
  return (
    <div className="field">
      <span className="label">{label}</span>
      {value !== null ? (
        <div className="picked">
          {value === ALL ? <UsersIcon size={20} /> : <Avatar name={value.name} src={value.avatar} size={28} />}
          <span className="grow cut">{value === ALL ? 'Everyone' : <>{value.name} <span className="faint">{value.email}</span></>}</span>
          <IconButton size="s" label="Pick someone else" onClick={() => onChange(null)}><XIcon size={16} /></IconButton>
        </div>
      ) : (
        <div className="choose-one">
          <div className="with-icon"><MagnifyingGlassIcon size={18} /><input className="input" aria-label={`${label}: search`} placeholder="Name or address" aria-invalid={Boolean(error)} value={text} onChange={(e) => setText(e.target.value)} /></div>
          <div className="choose-list">
            {everyone && !q && <button type="button" className="menu-item" onClick={() => onChange(ALL)}><UsersIcon size={20} />Everyone</button>}
            {data?.items.slice(0, 5).map((u) => <button key={u.id} type="button" className="menu-item" onClick={() => onChange(u)}><Avatar name={u.name} src={u.avatar} size={26} /><span className="cut">{u.name} <span className="faint">{u.email}</span></span></button>)}
            {data && !data.items.length && <p className="faint small" style={{ padding: '8px 11px' }}>Nobody by that name.</p>}
          </div>
        </div>
      )}
      {error && <span className="error"><WarningCircleIcon size={16} weight="fill" />{error}</span>}
    </div>
  )
}

/** A whole number with its unit. Half-typed values stay in the box and are reported as they are, so the server can object. */
export function NumberField({ label, value, onChange, unit, hint, error }: { label: string; value: number; onChange: (value: number) => void; unit?: string; hint?: ReactNode; error?: string }) {
  const [text, setText] = useState<string | null>(null)
  return (
    <Field label={label} hint={hint} error={error}>
      {(props) => (
        <span className="row">
          <input className="input num" style={{ width: 96 }} inputMode="numeric" {...props} value={text ?? String(value)} onChange={(e) => { const digits = e.target.value.replace(/\D/g, '').slice(0, 5); setText(digits); onChange(Number(digits)) }} onBlur={() => setText(null)} />
          {unit && <span className="dim">{unit}</span>}
        </span>
      )}
    </Field>
  )
}

/** A short list of words, such as categories. */
export function Words({ label, values, onChange, placeholder, hint, error, max = 60 }: { label: string; values: string[]; onChange: (values: string[]) => void; placeholder: string; hint?: ReactNode; error?: string; max?: number }) {
  const [text, setText] = useState('')
  const add = () => {
    const word = text.trim()
    if (word && !values.some((v) => v.toLowerCase() === word.toLowerCase())) onChange([...values, word])
    setText('')
  }
  return (
    <Field label={label} hint={hint} error={error}>
      {(props) => (
        <div className="words">
          {values.map((word) => <span key={word} className="chip">{word}<button type="button" aria-label={`Remove ${word}`} onClick={() => onChange(values.filter((v) => v !== word))}><XIcon size={13} weight="bold" /></button></span>)}
          <input
            {...props} value={text} maxLength={max} placeholder={values.length ? 'Add another' : placeholder} onChange={(e) => setText(e.target.value)} onBlur={add}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add() }
              if (e.key === 'Backspace' && !text) onChange(values.slice(0, -1))
            }}
          />
        </div>
      )}
    </Field>
  )
}

/** One answer out of a few, where each needs a sentence of its own. */
export function Choices<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: { value: T; label: string; text: ReactNode }[] }) {
  const name = useId()
  return (
    <fieldset className="choices">
      <legend className="sr">{label}</legend>
      {options.map((o) => (
        <label key={o.value}>
          <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
          <i aria-hidden />
          <span className="col grow"><strong>{o.label}</strong><span className="dim small">{o.text}</span></span>
        </label>
      ))}
    </fieldset>
  )
}
