import { address, color, email, z } from '../lib/validate.ts'

/** What may be sent to the server about mailboxes and messages, shared by the personal and admin routes. */

const server = z.object({
  host: z.string({ error: 'Enter a server name.' }).trim().toLowerCase().min(1, 'Enter a server name.').max(190).regex(/^[a-z0-9.-]+$/, 'Enter only the server name, like mail.example.com.'),
  port: z.coerce.number({ error: 'Enter a port.' }).int('Enter a port.').min(1, 'Enter a port.').max(65535, 'Ports go up to 65535.'),
  security: z.enum(['tls', 'starttls', 'none']),
})
const signature = z.string().max(60_000, 'That signature is too long.')
const displayName = z.string().trim().max(120, 'Use 120 characters or fewer.')

export const accountInput = z
  .object({
    provider: z.enum(['gmail', 'yahoo', 'yandex', 'custom']),
    email,
    displayName: displayName.default(''),
    username: z.string().trim().max(190).optional(),
    password: z.string({ error: 'Enter the password.' }).min(1, 'Enter the password.').max(500),
    imap: server.optional(),
    smtp: server.optional(),
    color: color.optional(),
    signature: signature.optional(),
  })
  .refine((a) => a.provider !== 'custom' || a.imap, { path: ['imap.host'], message: 'Enter the incoming server.' })
  .refine((a) => a.provider !== 'custom' || a.smtp, { path: ['smtp.host'], message: 'Enter the outgoing server.' })

export const accountChanges = z.object({
  displayName: displayName.optional(),
  color: color.optional(),
  signature: signature.optional(),
  badgeInSignature: z.boolean().optional(),
  isDefault: z.literal(true).optional(),
  username: z.string().trim().max(190).optional(),
  password: z.string().max(500).optional().transform((p) => p || undefined),
  imap: server.optional(),
  smtp: server.optional(),
})

const people = z.array(address).max(500, 'A message can have up to 500 recipients.').default([])
export const messageInput = z.object({
  accountId: z.coerce.number().int().positive().nullable().default(null),
  to: people,
  cc: people,
  bcc: people,
  subject: z.string().max(900, 'That subject is too long.').default(''),
  html: z.string().max(12_000_000, 'That message is too long.').default(''),
  attachments: z.array(z.string().max(40)).max(100, 'A message can have up to 100 attachments.').default([]),
  reply: z
    .object({ kind: z.enum(['reply', 'forward', 'draft']), sourceId: z.coerce.number().int().positive(), inReplyTo: z.string().max(1000).nullable().default(null), references: z.array(z.string().max(1000)).max(100).default([]) })
    .nullable()
    .default(null),
})
