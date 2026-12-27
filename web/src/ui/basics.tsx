import type { ComponentProps, CSSProperties, MouseEvent, ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'
import { ArrowClockwiseIcon, CircleNotchIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { messageOf } from '@/lib/api'
import { initials } from '@/lib/format'

type Kind = 'main' | 'quiet' | 'danger'
interface Look {
  kind?: Kind
  size?: 's' | 'l'
  wide?: boolean
  icon?: ReactNode
}

export const Spinner = ({ size = 18 }: { size?: number }) => <CircleNotchIcon size={size} weight="bold" className="spin" aria-hidden />

/** For actions on one thing after the other in the same place: the second half of a double click would already hit the next one, unseen. */
export const once = (run: () => unknown) => (event: MouseEvent) => {
  if (event.detail < 2) run()
}

export function Button({ kind, size, wide, icon, busy, children, type = 'button', ...rest }: ComponentProps<'button'> & Look & { busy?: boolean }) {
  // After a form is sent, the next one may appear in the same place.
  const click = type !== 'submit' ? rest.onClick : (event: MouseEvent<HTMLButtonElement>) => (event.detail > 1 ? event.preventDefault() : rest.onClick?.(event))
  return (
    <button {...rest} onClick={click} type={type} className={`btn ${rest.className ?? ''}`} data-kind={kind} data-size={size} data-wide={wide} data-busy={busy || undefined} aria-busy={busy || undefined}>
      {busy ? <Spinner /> : icon}
      {children}
    </button>
  )
}

export function LinkButton({ kind, size, wide, icon, children, ...rest }: LinkProps & Look) {
  return (
    <Link {...rest} className={`btn ${rest.className ?? ''}`} data-kind={kind} data-size={size} data-wide={wide}>
      {icon}
      {children}
    </Link>
  )
}

/** A button that is only an icon always carries its name, for screen readers and as a tooltip. */
export function IconButton({ label, keys, size, on, children, ...rest }: Omit<ComponentProps<'button'>, 'aria-label'> & { label: string; keys?: string; size?: 's'; on?: boolean }) {
  return (
    <button type="button" {...rest} className={`icon-btn ${rest.className ?? ''}`} aria-label={label} aria-pressed={on} data-tip={label} data-keys={keys} data-size={size} data-on={on}>
      {children}
    </button>
  )
}

/* ---------- Blue tick ---------- */

const BADGE = (() => {
  const lobes = 10
  const at = (i: number) => {
    const angle = (i / lobes) * Math.PI * 2 - Math.PI / 2
    return `${(12 + 9.6 * Math.cos(angle)).toFixed(2)} ${(12 + 9.6 * Math.sin(angle)).toFixed(2)}`
  }
  return `M${at(0)}${Array.from({ length: lobes }, (_, i) => `A3.45 3.45 0 0 1 ${at(i + 1)}`).join('')}Z`
})()

export function Tick({ size = 18, label = 'Verified' }: { size?: number; label?: string }) {
  return (
    <svg className="tick" width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={label} data-tip={label}>
      <path d={BADGE} fill="var(--tick)" />
      <path d="m7.700 12.400 3 3 5.800-6.300" fill="none" stroke="#fff" strokeWidth="2.300" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function Avatar({ name, src, size }: { name: string; src?: string | null; size?: number }) {
  return (
    <span className="avatar" style={size ? ({ '--s': `${size}px` } as CSSProperties) : undefined} aria-hidden>
      {src ? <img src={src} alt="" /> : initials(name)}
    </span>
  )
}

export const Dot = ({ color }: { color: string }) => <span className="dot" style={{ background: color }} aria-hidden />

export function Tag({ tone, icon, children }: { tone?: 'good' | 'warn' | 'bad'; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className="tag" data-tone={tone}>
      {icon}
      {children}
    </span>
  )
}

export function Notice({ tone, icon, children, action }: { tone?: 'warn' | 'bad'; icon?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="notice" data-tone={tone} role={tone === 'bad' ? 'alert' : undefined}>
      {icon ?? (tone && <WarningCircleIcon size={20} weight="fill" />)}
      <div className="grow">{children}</div>
      {action}
    </div>
  )
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function Problem({ error, retry, title = 'This could not be loaded' }: { error: unknown; retry?: () => void; title?: string }) {
  return (
    <Empty icon={<WarningCircleIcon size={36} />} title={title} action={retry && <Button onClick={retry} icon={<ArrowClockwiseIcon size={18} />}>Try again</Button>}>
      {messageOf(error)}
    </Empty>
  )
}

export function Bones({ rows = 6, height = 20, gap = 14 }: { rows?: number; height?: number; gap?: number }) {
  return (
    <div className="col" style={{ gap }} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="bone" style={{ height, width: `${92 - ((i * 37) % 41)}%`, animationDelay: `${i * 70}ms` }} />
      ))}
    </div>
  )
}

export const Loading = () => (
  <div className="empty" role="status" aria-label="Loading">
    <Spinner size={26} />
  </div>
)

export function Meter({ value, color, label }: { value: number; color?: string; label: string }) {
  const percent = Math.min(100, Math.max(0, value * 100))
  return (
    <div className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} style={{ '--c': color } as CSSProperties}>
      <i style={{ width: `${percent > 0 ? Math.max(1.5, percent) : 0}%` }} />
    </div>
  )
}
