import { z } from 'zod'
import { EMAIL } from '../../shared/email.ts'
import { invalid } from './errors.ts'

/** Parses request data, turning problems into one message per field. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data ?? {})
  if (result.success) return result.data
  const fields: Record<string, string> = {}
  for (const issue of result.error.issues) fields[issue.path.join('.') || '_'] ??= issue.message
  throw invalid(fields)
}

export const id = z.coerce.number().int().positive()
export const email = z
  .string({ error: 'Enter an email address.' })
  .trim()
  .toLowerCase()
  .max(190, 'That address is too long.')
  .regex(EMAIL, 'Enter a full email address, like name@example.com.')
export const name = z.string({ error: 'Enter a name.' }).trim().min(1, 'Enter a name.').max(120, 'Use 120 characters or fewer.')
export const color = z.string().regex(/^#[0-9a-f]{6}$/i, 'Pick a color.')
export const address = z.object({ name: z.string().trim().max(200).default(''), email })
/** Where a site is opened: protocol and name, nothing behind them. */
export const siteAddress = z
  .string({ error: 'Enter the address of this site.' })
  .trim()
  .toLowerCase()
  .max(190, 'That address is too long.')
  .transform((v) => v.replace(/\/+$/, ''))
  .refine((v) => /^https?:\/\/[a-z0-9.-]+(:\d+)?$/.test(v) && URL.canParse(v), 'Enter an address like https://inbox.example.com, without anything behind it.')
export { z }
