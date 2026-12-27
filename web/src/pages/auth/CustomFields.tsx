import type { ProfileField } from '@shared/settings'
import { AreaField, SelectField, TextField } from '@/ui'

/** The extra questions an administrator has added to profiles. */
export function CustomFields({ fields, values, onChange, errorOf }: { fields: ProfileField[]; values: Record<string, string>; onChange: (values: Record<string, string>) => void; errorOf: (name: string) => string | undefined }) {
  return fields.map((f) => {
    const props = { label: f.required ? f.label : <>{f.label} <span className="faint">(optional)</span></>, value: values[f.key] ?? '', error: errorOf(`customFields.${f.key}`), onChange: (value: string) => onChange({ ...values, [f.key]: value }) }
    if (f.type === 'textarea') return <AreaField key={f.key} {...props} />
    if (f.type === 'select') return <SelectField key={f.key} {...props} options={[{ value: '', label: 'Choose one' }, ...f.options]} />
    return <TextField key={f.key} {...props} type={{ number: 'number', date: 'date', url: 'url', phone: 'tel', text: 'text' }[f.type]} placeholder={f.type === 'url' ? 'https://' : undefined} />
  })
}
