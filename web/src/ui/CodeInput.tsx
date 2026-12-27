import { useEffect, useRef } from 'react'
import { Field } from './fields'

/** Six digits from an authenticator app. Submits by itself once the last one is in. */
export function CodeInput({ value, onChange, onComplete, error, label = 'Code from your authenticator app' }: { value: string; onChange: (value: string) => void; onComplete?: (value: string) => void; error?: string; label?: string }) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (error) input.current?.select()
  }, [error])
  return (
    <Field label={label} error={error}>
      {(props) => (
        <input
          {...props} ref={input} className="input code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus data-autofocus placeholder="000000"
          value={value}
          onChange={(e) => {
            const next = e.target.value.replace(/\D/g, '').slice(0, 6)
            onChange(next)
            if (next.length === 6 && next !== value) onComplete?.(next)
          }}
        />
      )}
    </Field>
  )
}
