import { useEffect, useId, useRef, useState, type ComponentProps, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { CheckIcon, EyeIcon, EyeSlashIcon, MinusIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { ApiError, messageOf } from '@/lib/api'
import { IconButton } from './basics'

interface Shell {
  label: ReactNode
  hint?: ReactNode
  error?: string
}

/** Label above, the control, then help or what is wrong with it. */
export function Field({ label, hint, error, children }: Shell & { children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby': string | undefined }) => ReactNode }) {
  const id = useId()
  const note = error || hint ? `${id}-note` : undefined
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': note })}
      {error ? (
        <span className="error" id={note}>
          <WarningCircleIcon size={16} weight="fill" />
          {error}
        </span>
      ) : (
        hint && <span className="hint" id={note}>{hint}</span>
      )}
    </div>
  )
}

type Bound<P> = Omit<P, 'onChange' | 'value'> & Shell & { value: string; onChange: (value: string) => void }

export function TextField({ label, hint, error, value, onChange, ...rest }: Bound<ComponentProps<'input'>>) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(props) => <input className="input" {...rest} {...props} value={value} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  )
}

export function AreaField({ label, hint, error, value, onChange, ...rest }: Bound<ComponentProps<'textarea'>>) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(props) => <textarea className="input" {...rest} {...props} value={value} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  )
}

export type Choice = string | { value: string; label: string; disabled?: boolean }
const choices = (options: readonly Choice[]) =>
  options.map((o) => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>))

export function SelectField({ label, hint, error, value, onChange, options, ...rest }: Bound<ComponentProps<'select'>> & { options: readonly Choice[] }) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(props) => <select className="input" {...rest} {...props} value={value} onChange={(e) => onChange(e.target.value)}>{choices(options)}</select>}
    </Field>
  )
}

/** A select without a visible label, for toolbars. */
export function SmallSelect({ label, value, onChange, options, ...rest }: Omit<ComponentProps<'select'>, 'onChange' | 'size'> & { label: string; value: string; onChange: (value: string) => void; options: readonly Choice[] }) {
  return (
    <select className="input" data-size="s" aria-label={label} style={{ width: 'auto' }} {...rest} value={value} onChange={(e) => onChange(e.target.value)}>
      {choices(options)}
    </select>
  )
}

export function PasswordField({ label, hint, error, value, onChange, ...rest }: Bound<ComponentProps<'input'>>) {
  const [shown, setShown] = useState(false)
  return (
    <Field label={label} hint={hint} error={error}>
      {(props) => (
        <div className="with-icon" data-end="true">
          <input className="input" autoCapitalize="none" autoCorrect="off" spellCheck={false} {...rest} {...props} type={shown ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} />
          <IconButton label={shown ? 'Hide' : 'Show'} size="s" onClick={() => setShown(!shown)} tabIndex={-1}>
            {shown ? <EyeSlashIcon size={19} /> : <EyeIcon size={19} />}
          </IconButton>
        </div>
      )}
    </Field>
  )
}

/** Exact color with the browser's own picker, and a box to type it in. */
export function ColorField({ label, hint, error, value, onChange, clearable }: Shell & { value: string; onChange: (value: string) => void; clearable?: string }) {
  const [text, setText] = useState<string | null>(null)
  return (
    <Field label={label} hint={hint} error={error}>
      {(props) => (
        <div className="row">
          <input type="color" className="input" aria-label="Pick a color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff'} onChange={(e) => onChange(e.target.value)} />
          <input
            className="input num" {...props} style={{ width: 110 }} spellCheck={false} placeholder={clearable}
            value={text ?? value}
            onChange={(e) => {
              setText(e.target.value)
              const typed = e.target.value.trim()
              if (/^#?[0-9a-f]{6}$/i.test(typed)) onChange(`#${typed.replace('#', '').toLowerCase()}`)
              else if (!typed && clearable) onChange('')
            }}
            onBlur={() => setText(null)}
          />
        </div>
      )}
    </Field>
  )
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />
}

export function SwitchRow({ title, children, checked, onChange, disabled }: { title: string; children?: ReactNode; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <div className="switch-row" onClick={(e) => !disabled && !(e.target as HTMLElement).closest('.switch,a,button') && onChange(!checked)}>
      <div className="col" style={{ gap: 2 }}>
        <span className="label">{title}</span>
        {children && <span className="small faint prose">{children}</span>}
      </div>
      <Switch checked={checked} onChange={onChange} label={title} disabled={disabled} />
    </div>
  )
}

export function Check({ checked, onChange, label }: { checked: boolean | 'mixed'; onChange: (checked: boolean, event: { shiftKey: boolean }) => void; label: string }) {
  return (
    <button
      type="button" role="checkbox" className="check" aria-checked={checked} aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        onChange(checked !== true, e)
      }}
    >
      {checked === 'mixed' ? <MinusIcon size={13} weight="bold" /> : <CheckIcon size={13} weight="bold" />}
    </button>
  )
}

/** One choice out of a few, all visible. Arrow keys move between them. */
export function Segments<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: readonly { value: T; label: string; icon?: ReactNode }[] }) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const move = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const next = (options.findIndex((o) => o.value === value) + step + options.length) % options.length
    onChange(options[next]!.value)
    ;(box.current?.children[next] as HTMLElement | undefined)?.focus()
  }
  return (
    <div className="segments" role="radiogroup" aria-label={label} ref={box} onKeyDown={move}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1} onClick={() => onChange(o.value)}>
          {o.value === value && <motion.i className="pill" layoutId={id} transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
          {o.icon}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  )
}

export const FormProblem = ({ children }: { children: ReactNode }) =>
  children ? (
    <div className="form-error" role="alert">
      <WarningCircleIcon size={18} weight="fill" />
      <span>{children}</span>
    </div>
  ) : null

/** Values, busy state and errors of one form. Errors land on the field they belong to. */
export function useForm<T extends Record<string, unknown>>(initial: T | (() => T)) {
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const shown = useRef(new Set<string>())
  const form = useRef<HTMLFormElement>(null)
  // Mistakes are explained next to the field, in the app's own words, instead of in the browser's bubble.
  useEffect(() => {
    if (form.current) form.current.noValidate = true
  })

  const set = <K extends keyof T>(name: K, value: T[K]) => {
    setValues((v) => ({ ...v, [name]: value }))
    setErrors((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== name && !key.startsWith(`${String(name)}.`))))
  }
  const field = <K extends keyof T & string>(name: K) => {
    shown.current.add(name)
    return { name, value: values[name] as T[K] & string, error: errors[name], onChange: (value: string) => set(name, value as T[K]) }
  }
  const errorOf = (name: string) => {
    shown.current.add(name)
    return errors[name]
  }
  const fail = (error: unknown) => {
    const fields = error instanceof ApiError ? error.fields : {}
    const names = Object.keys(fields)
    setErrors(fields)
    const homeless = names.filter((n) => !shown.current.has(n)).map((n) => fields[n]!)
    setProblem(names.length ? homeless.join(' ') : messageOf(error))
    setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
  }
  const submit = (work: (values: T) => Promise<unknown>) => async (event?: FormEvent) => {
    event?.preventDefault()
    event?.stopPropagation()
    if (busy) return
    setBusy(true)
    setErrors({})
    setProblem('')
    try {
      await work(values)
    } catch (error) {
      fail(error)
    } finally {
      setBusy(false)
    }
  }
  return { values, set, setValues, field, errorOf, errors, problem, setProblem, busy, submit, ref: form }
}

/** A value set by dragging. `onDone` runs when the finger or mouse lets go. */
export function Slider({ label, value, onChange, onDone, min = -100, max = 100, step = 1, show = String }: { label: string; value: number; onChange: (value: number) => void; onDone?: () => void; min?: number; max?: number; step?: number; show?: (value: number) => string }) {
  const zero = min < 0 && max > 0 ? -min / (max - min) : 0
  const at = (value - min) / (max - min)
  const id = useId()
  return (
    <div className="slider">
      <span className="row"><label className="grow" htmlFor={id}>{label}</label><output className="num faint" htmlFor={id}>{show(value)}</output></span>
      <input
        id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} onPointerUp={onDone} onKeyUp={onDone} onDoubleClick={() => { onChange(min < 0 ? 0 : value); onDone?.() }}
        style={{ '--from': `${Math.min(zero, at) * 100}%`, '--to': `${Math.max(zero, at) * 100}%` } as CSSProperties}
      />
    </div>
  )
}
