/** Shapes that travel between the server and the browser. */

export type Provider = 'gmail' | 'yahoo' | 'yandex' | 'custom'
export type Security = 'tls' | 'starttls' | 'none'
export type Role = 'user' | 'admin'
export type UserStatus = 'active' | 'pending' | 'suspended'
export type FolderRole = 'inbox' | 'sent' | 'drafts' | 'trash' | 'spam' | 'archive' | 'all' | 'starred'

export interface ServerSettings {
  host: string
  port: number
  security: Security
}

export interface Preferences {
  /** Remote pictures in mail: ask each time, or always load them. */
  remoteImages: 'ask' | 'always'
  density: 'comfortable' | 'compact'
  /** Reading pane beside the list, or messages opening on their own. */
  readingPane: 'right' | 'off'
  desktopNotifications: boolean
}

export const defaultPreferences: Preferences = {
  remoteImages: 'ask',
  density: 'comfortable',
  readingPane: 'right',
  desktopNotifications: false,
}

export interface Me {
  id: number
  name: string
  email: string
  role: Role
  avatar: string | null
  twoFactor: boolean
  hasPassword: boolean
  googleLinked: boolean
  preferences: Preferences
  customFields: Record<string, string>
  createdAt: string
  /** Something the person must do before they can carry on. */
  gate: 'password' | 'two_factor' | null
  unreadNotifications: number
}

export interface Account {
  id: number
  provider: Provider
  email: string
  displayName: string
  username: string
  authType: 'password' | 'oauth'
  imap: ServerSettings
  smtp: ServerSettings
  color: string
  signature: string
  isDefault: boolean
  status: 'ok' | 'auth_error' | 'error'
  statusMessage: string | null
  /** Google sign-in was granted Drive access. */
  hasDrive: boolean
  verified: { at: string; name: string; code: string } | null
  badgeInSignature: boolean
  secretUpdatedAt: string
  lastSyncAt: string | null
  createdAt: string
}

export interface Folder {
  id: number
  accountId: number
  path: string
  name: string
  parentPath: string
  role: FolderRole | null
  selectable: boolean
  total: number
  unread: number
}

export interface MailSummary {
  accounts: Account[]
  folders: Folder[]
  drafts: number
}

export interface Address {
  name: string
  email: string
}

export interface MessageListItem {
  id: number
  accountId: number
  folderId: number
  subject: string
  from: Address
  /** The sender holds this app's blue tick and the message was authenticated as really coming from them. */
  fromVerified: boolean
  to: Address[]
  date: string
  snippet: string
  seen: boolean
  flagged: boolean
  answered: boolean
  hasAttachments: boolean
}

export interface MessagePage {
  items: MessageListItem[]
  nextCursor: string | null
  /** Accounts that could not be reached while building this page. */
  problems: { accountId: number; message: string }[]
}

export interface Attachment {
  part: string
  name: string
  mime: string
  size: number
  inline: boolean
}

export interface MessageDetail extends MessageListItem {
  cc: Address[]
  bcc: Address[]
  replyTo: Address[]
  messageId: string | null
  folderRole: FolderRole | null
  size: number
  html: string | null
  text: string | null
  hasRemoteContent: boolean
  /** Its HTML was too tangled to show safely, so only the words are here. */
  textOnly: boolean
  attachments: Attachment[]
}

export interface Upload {
  id: string
  name: string
  mime: string
  size: number
}

export interface ReplyContext {
  /** `draft` continues a draft that was started in another mail app. */
  kind: 'reply' | 'forward' | 'draft'
  /** Message being answered or continued. */
  sourceId: number
  inReplyTo: string | null
  references: string[]
}

export interface Draft {
  id: number
  accountId: number | null
  to: Address[]
  cc: Address[]
  bcc: Address[]
  subject: string
  html: string
  attachments: Upload[]
  reply: ReplyContext | null
  updatedAt: string
}

export type StorageKind = 'drive' | 'mailbox'

export interface StorageSpace {
  /** `d<account>` for Google Drive, `m<account>` for files kept inside the mailbox. */
  id: string
  kind: StorageKind
  accountId: number
  email: string
  provider: Provider
  color: string
  used: number | null
  total: number | null
  maxFileSize: number
  problem: string | null
}

export interface FileItem {
  /** Storage id and the file's own id, e.g. `d12~1AbC` or `m12~40`. */
  id: string
  name: string
  mime: string
  size: number
  isFolder: boolean
  parentId: string | null
  modifiedAt: string
  hasThumb: boolean
  /** Opens the file in Google's own editor (Drive only). */
  webLink: string | null
  /** A Google Docs, Sheets or Slides file, which has no bytes of its own to download. */
  isGoogleDoc: boolean
}

export interface FilePage {
  items: FileItem[]
  nextPageToken: string | null
  /** The way down to the open folder. It begins with the storage itself, which the page names. */
  trail: { id: string; name: string }[]
}

export interface Template {
  id: number
  owner: 'me' | 'library'
  name: string
  category: string
  subject: string
  source: 'blocks' | 'html' | 'import'
  html: string
  design: unknown | null
  published: boolean
  uses: number
  updatedAt: string
}
/** Lists leave out the content, which can be large; it is loaded when a template comes into view. */
export type TemplateSummary = Omit<Template, 'html' | 'design'>

export type VerificationStatus = 'pending' | 'approved' | 'rejected' | 'canceled'

export interface VerificationRequest {
  id: number
  accountId: number
  accountEmail: string
  provider: Provider
  fullName: string
  category: string
  website: string
  reason: string
  documents: { name: string; mime: string; size: number }[]
  status: VerificationStatus
  reviewNote: string | null
  createdAt: string
  reviewedAt: string | null
}

export interface Notification {
  id: number
  kind: string
  title: string
  body: string
  link: string | null
  read: boolean
  createdAt: string
}

export interface SessionInfo {
  id: string
  current: boolean
  ip: string | null
  device: string
  createdAt: string
  lastSeenAt: string
}

/** Pushed to the browser as things happen. */
export type LiveEvent =
  | { type: 'mail.new'; accountId: number; folderId: number; messages: { id: number; from: string; subject: string }[] }
  | { type: 'mail.changed'; accountId: number; folderId?: number }
  | { type: 'account.changed'; accountId: number }
  | { type: 'notification'; title: string; body: string; link: string | null }
  | { type: 'me.changed' }

/** Whether this server gets through to the big mail services. */
export interface Reach {
  ok: boolean
  /** Another server answered instead of one of them, as with a hosting company that keeps mail on its own servers. */
  replaced: boolean
  services: { name: string; imap: string; smtp: string; receives: boolean; sends: boolean }[]
}

/** What the page that sets up a new site needs to know before it asks. */
export interface SetupStart {
  /** cPanel puts it in front of the name of every database and user. */
  prefix: string
  database: string
  user: string
  /** The database is settled, only its administrator is missing. */
  known: boolean
  minPasswordLength: number
}

/** The same for pages that ask every few seconds, where hosting does not let connections stay open. */
export interface RecentEvents {
  events: LiveEvent[]
  /** Something may have happened that is not among them, so everything on the screen has to be loaded again. */
  missed: boolean
  /** To be sent along the next time. */
  next: string
}

/* ---------- Admin ---------- */

export interface AdminUser {
  id: number
  name: string
  email: string
  role: Role
  status: UserStatus
  avatar: string | null
  twoFactor: boolean
  hasPassword: boolean
  googleLinked: boolean
  mustChangePassword: boolean
  customFields: Record<string, string>
  lastLoginAt: string | null
  lastLoginIp: string | null
  createdAt: string
  counts: { accounts: number; verified: number; templates: number; files: number; sent: number }
}

export interface AdminAccount extends Account {
  user: { id: number; name: string; email: string }
}

export interface AdminVerification extends VerificationRequest {
  user: { id: number; name: string; email: string }
  reviewer: string | null
  accountVerified: boolean
}

export interface AuditEntry {
  id: number
  actor: string
  action: string
  detail: string
  ip: string | null
  createdAt: string
}

export interface AdminOverview {
  totals: { users: number; accounts: number; verified: number; pendingVerifications: number; pendingUsers: number; templates: number; files: number; sent30: number }
  previous: { users: number; accounts: number; sent30: number }
  signups: { day: string; count: number }[]
  sent: { day: string; count: number }[]
  providers: { provider: Provider; count: number }[]
  accountHealth: { ok: number; auth_error: number; error: number }
  recentUsers: { id: number; name: string; email: string; avatar: string | null; status: UserStatus; createdAt: string }[]
  recentActivity: AuditEntry[]
}

export interface DataColumn {
  key: string
  label: string
  kind: 'text' | 'number' | 'size' | 'date' | 'bool'
}
export interface DataField {
  key: string
  label: string
  type: 'text' | 'email' | 'textarea' | 'user' | 'audience'
  required: boolean
}
/** One table on the admin's Data page, described well enough for the page to draw and edit it. */
export interface DatasetInfo {
  key: string
  label: string
  description: string
  count: number
  columns: DataColumn[]
  add: DataField[] | null
  edit: DataField[] | null
  canDelete: boolean
  /** What deleting a row does, shown before it happens. */
  deleteNote: string
  /** A page of its own that does more with these records. */
  page: string | null
}
export interface Paged<T> { items: T[]; total: number; page: number; pages: number }

/** Everything the panel knows about one person. */
export interface AdminUserDetail {
  user: AdminUser
  accounts: Account[]
  sessions: { ip: string | null; device: string; createdAt: string; lastSeenAt: string }[]
  verifications: VerificationRequest[]
  templates: TemplateSummary[]
  files: { id: number; name: string; mime: string; size: number; accountId: number; accountEmail: string; modifiedAt: string }[]
  contacts: { id: number; name: string; email: string; uses: number; lastUsedAt: string }[]
  activity: AuditEntry[]
  sent: { day: string; count: number }[]
  drafts: number
}
