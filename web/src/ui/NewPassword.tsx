import type { CSSProperties } from 'react'
import { useSite } from '@/lib/site'
import { PasswordField } from './fields'

/** A rough measure of how long a guess would take: length counts most, variety a little. */
function strength(password: string): 0 | 1 | 2 | 3 | 4 {
  if (!password) return 0
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^\w\s]/, /\s/].filter((r) => r.test(password)).length
  const bits = Math.min(new Set(password).size * 1.6, password.length) * (3.1 + kinds * 0.45)
  return bits < 34 ? 1 : bits < 48 ? 2 : bits < 64 ? 3 : 4
}
const WORDS = ['', 'Easy to guess', 'Could be stronger', 'Good', 'Strong']
const COLORS = ['', 'var(--bad)', 'var(--warn)', 'var(--good)', 'var(--good)']

export function NewPassword({ value, onChange, error, label = 'Password', name = 'password', autoFocus }: { value: string; onChange: (value: string) => void; error?: string; label?: string; name?: string; autoFocus?: boolean }) {
  const min = useSite((s) => s.minPasswordLength)
  const short = value.length < min
  const level = short ? (value ? 1 : 0) : Math.max(2, strength(value))
  return (
    <div className="col" style={{ gap: 9 }}>
      <PasswordField
        label={label} name={name} value={value} onChange={onChange} error={error} autoComplete="new-password" autoFocus={autoFocus}
        hint={!value ? `At least ${min} characters. A few unrelated words work well.` : short ? `${min - value.length} more to go.` : `${WORDS[level]}.`}
      />
      <div className="strength" aria-hidden style={{ '--c': COLORS[level] } as CSSProperties}>
        {[1, 2, 3, 4].map((i) => <i key={i} data-on={i <= level} />)}
      </div>
    </div>
  )
}
