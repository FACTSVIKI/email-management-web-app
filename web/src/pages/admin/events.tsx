import type { AuditEntry } from '@shared/types'
import { dateTime, list } from '@/lib/format'
import { EnvelopeSimpleIcon, FileIcon, GearSixIcon, KeyIcon, LayoutIcon, SealCheckIcon, TableIcon, UserIcon, WarningCircleIcon, type Icon } from '@phosphor-icons/react'

/** What the short names in the activity log mean. */
export const ACTIONS: Record<string, string> = {
  'auth.signed_in': 'Signed in',
  'auth.failed': 'Wrong password',
  'auth.password_changed': 'Changed their password',
  'auth.password_reset': 'Chose a new password through a link',
  'auth.reset_requested': 'Asked for a password link',
  'auth.google_linked': 'Turned on signing in with Google',
  'auth.google_unlinked': 'Turned off signing in with Google',
  'auth.recovery_codes_replaced': 'Made new recovery codes',
  'auth.signed_out_elsewhere': 'Signed out their other devices',
  'auth.two_factor_on': 'Turned on 2-step verification',
  'auth.two_factor_off': 'Turned off 2-step verification',
  'user.registered': 'Created an account',
  'user.left': 'Deleted their own account',
  'user.email_changed': 'Changed their sign-in address',
  'user.created': 'Added a user',
  'user.approved': 'Let a new user in',
  'user.reactivated': 'Reactivated a user',
  'user.suspended': 'Suspended a user',
  'user.pending': 'Put a user back on the waiting list',
  'user.made_admin': 'Made a user an administrator',
  'user.made_member': 'Took administrator rights from a user',
  'user.edited': 'Edited a user',
  'user.password_set': 'Set a new password for a user',
  'user.reset_link': 'Made a password link for a user',
  'user.two_factor_removed': 'Turned off 2-step verification for a user',
  'user.signed_out': 'Signed a user out everywhere',
  'user.deleted': 'Deleted a user',
  'account.connected': 'Connected a mailbox',
  'account.edited': 'Edited a mailbox',
  'account.password_updated': 'Saved a new mailbox password',
  'account.removed': 'Removed a mailbox',
  'verification.requested': 'Asked for the blue tick',
  'verification.approved': 'Approved a request for the blue tick',
  'verification.declined': 'Declined a request for the blue tick',
  'verification.granted': 'Gave the blue tick directly',
  'verification.removed': 'Took the blue tick away',
  'verification.deleted': 'Deleted a request for the blue tick',
  'library.created': 'Added a ready-made template',
  'library.edited': 'Edited a ready-made template',
  'library.shown': 'Published a ready-made template',
  'library.hidden': 'Hid a ready-made template',
  'library.deleted': 'Deleted a ready-made template',
  'template.created': 'Made a template for a user',
  'template.edited': 'Edited a user’s template',
  'template.deleted': 'Deleted a user’s template',
  'file.added': 'Added a file for a user',
  'data.added': 'Added a record',
  'data.edited': 'Edited a record',
  'data.deleted': 'Deleted a record',
  'data.exported': 'Exported data',
  'settings.changed': 'Changed the settings',
}

const PARTS: Record<string, string> = {
  brand: 'look', registration: 'who can join', security: 'sign-in rules', providers: 'kinds of mailboxes', limits: 'limits', verification: 'blue tick', templateCategories: 'template categories', profileFields: 'profile fields', nav: 'menus', dashboard: 'dashboard',
}
/** Settings are logged by their technical names, which would mean little here. */
export const detailOf = (entry: AuditEntry) => (entry.action === 'settings.changed' ? list(entry.detail.split(', ').map((part) => PARTS[part] ?? part)).replace(/^./, (c) => c.toUpperCase()) : entry.detail)

const ICONS: Record<string, Icon> = { auth: KeyIcon, user: UserIcon, account: EnvelopeSimpleIcon, verification: SealCheckIcon, library: LayoutIcon, template: LayoutIcon, file: FileIcon, data: TableIcon, settings: GearSixIcon }
export const KINDS = [
  { value: '', label: 'Everything' }, { value: 'auth', label: 'Signing in' }, { value: 'user', label: 'Users' }, { value: 'account', label: 'Mailboxes' }, { value: 'verification', label: 'Blue tick' }, { value: 'library', label: 'Ready-made templates' },
  { value: 'template', label: 'Users’ templates' }, { value: 'file', label: 'Files' }, { value: 'data', label: 'Records and exports' }, { value: 'settings', label: 'Settings' },
]
const nameIn = (actor: string) => actor.replace(/ <[^>]+>$/, '')

/** One thing that happened. Without a name it belongs to the person the page is about. */
export function ActivityLine({ entry, when, about }: { entry: AuditEntry; when: (date: string) => string; about?: string }) {
  const Mark = entry.action === 'auth.failed' ? WarningCircleIcon : (ICONS[entry.action.split('.')[0]!] ?? UserIcon)
  const detail = detailOf(entry)
  return (
    <li className="event" data-bad={entry.action === 'auth.failed'}>
      <Mark size={18} />
      <div className="grow">
        <p>{ACTIONS[entry.action] ?? entry.action}{detail && <span className="dim">: {detail}</span>}</p>
        <p className="faint small">{entry.actor !== about && <span title={entry.actor}>{nameIn(entry.actor)}, </span>}<time dateTime={entry.createdAt} title={dateTime(entry.createdAt)}>{when(entry.createdAt)}</time>{entry.ip && `, from ${entry.ip.replace(/^::ffff:/, '')}`}</p>
      </div>
    </li>
  )
}
