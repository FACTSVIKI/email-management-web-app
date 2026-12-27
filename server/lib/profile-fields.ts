import { invalid } from './errors.ts'
import { settings } from './settings.ts'

/** Keeps only fields the administrator has defined, checking each against its type. */
export function cleanCustomFields(input: Record<string, unknown>, options: { signUp?: boolean; partial?: boolean } = {}): Record<string, string> {
  const out: Record<string, string> = {}
  const problems: Record<string, string> = {}
  for (const field of settings().profileFields) {
    if (options.signUp && !field.onSignUp) continue
    const value = String(input[field.key] ?? '').trim().slice(0, field.type === 'textarea' ? 4000 : 500)
    if (!value) {
      if (field.required && !options.partial) problems[`customFields.${field.key}`] = `${field.label} is required.`
      continue
    }
    if (field.type === 'number' && !Number.isFinite(Number(value))) problems[`customFields.${field.key}`] = 'Enter a number.'
    else if (field.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) problems[`customFields.${field.key}`] = 'Pick a date.'
    else if (field.type === 'select' && !field.options.includes(value)) problems[`customFields.${field.key}`] = 'Pick one of the options.'
    else if (field.type === 'url' && !/^https?:\/\/[^\s]+$/i.test(value)) problems[`customFields.${field.key}`] = 'Enter a web address that starts with https://.'
    else if (field.type === 'phone' && !/^[+\d][\d\s().-]{4,30}$/.test(value)) problems[`customFields.${field.key}`] = 'Enter a phone number.'
    else out[field.key] = value
  }
  if (Object.keys(problems).length) throw invalid(problems)
  return out
}
