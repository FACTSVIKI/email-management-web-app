/** Everything an administrator can change without touching code. */

export interface NavItem {
  key: string
  label: string
  hidden: boolean
}

export interface ProfileField {
  key: string
  label: string
  type: 'text' | 'textarea' | 'number' | 'date' | 'select' | 'url' | 'phone'
  options: string[]
  required: boolean
  /** Shown on the sign-up form as well as on the profile. */
  onSignUp: boolean
}

export interface DashboardWidget {
  key: string
  hidden: boolean
  wide: boolean
}

export interface SiteSettings {
  brand: {
    name: string
    tagline: string
    /** File name of an uploaded logo, or null for the built-in mark. */
    logo: string | null
    /** Buttons and highlights. */
    accent: string
    /** The four folds of the envelope behind the glass, clockwise from the top left corner. */
    folds: [string, string, string, string]
    /** Blur behind panels, in pixels. */
    blur: number
    /** Panel tint, 0 (clear) to 100 (solid). */
    tint: number
    corners: 'sharp' | 'soft' | 'round'
  }
  registration: { mode: 'open' | 'approval' | 'closed'; google: boolean }
  security: { minPasswordLength: number; requireTwoFactor: 'off' | 'admins' | 'everyone'; sessionDays: number }
  providers: { gmail: boolean; yahoo: boolean; yandex: boolean; custom: boolean }
  limits: { accountsPerUser: number; attachmentMb: number; fileMb: number }
  verification: { enabled: boolean; instructions: string; requireDocument: boolean; categories: string[] }
  templateCategories: string[]
  profileFields: ProfileField[]
  nav: { user: NavItem[]; admin: NavItem[] }
  dashboard: DashboardWidget[]
}

export const defaultSettings: SiteSettings = {
  brand: {
    name: 'Nightpost',
    tagline: 'Every mailbox you own, in one place.',
    logo: null,
    accent: '#ffffff',
    folds: ['#ff5d4d', '#15b79a', '#ffb224', '#7c5cff'],
    blur: 46,
    tint: 52,
    corners: 'soft',
  },
  registration: { mode: 'open', google: true },
  security: { minPasswordLength: 10, requireTwoFactor: 'off', sessionDays: 30 },
  providers: { gmail: true, yahoo: true, yandex: true, custom: true },
  limits: { accountsPerUser: 20, attachmentMb: 25, fileMb: 100 },
  verification: {
    enabled: true,
    instructions: 'Tell us who runs this address. Attach something that proves it, such as an ID, a business registration or a link to a website that lists the address.',
    requireDocument: false,
    categories: ['Personal', 'Business', 'Creator', 'Organization', 'Government'],
  },
  templateCategories: ['Business', 'Marketing', 'Events', 'Orders', 'Personal', 'Newsletters'],
  profileFields: [],
  nav: {
    user: [
      { key: 'mail', label: 'Mail', hidden: false },
      { key: 'files', label: 'Files', hidden: false },
      { key: 'templates', label: 'Templates', hidden: false },
      { key: 'verification', label: 'Verification', hidden: false },
      { key: 'settings', label: 'Settings', hidden: false },
    ],
    admin: [
      { key: 'dashboard', label: 'Dashboard', hidden: false },
      { key: 'users', label: 'Users', hidden: false },
      { key: 'accounts', label: 'Mailboxes', hidden: false },
      { key: 'verification', label: 'Verification', hidden: false },
      { key: 'templates', label: 'Ready-made templates', hidden: false },
      { key: 'data', label: 'Data and export', hidden: false },
      { key: 'activity', label: 'Activity log', hidden: false },
      { key: 'customize', label: 'Customize', hidden: false },
      { key: 'settings', label: 'Settings', hidden: false },
    ],
  },
  dashboard: [
    { key: 'totals', hidden: false, wide: true },
    { key: 'sent', hidden: false, wide: false },
    { key: 'signups', hidden: false, wide: false },
    { key: 'verification', hidden: false, wide: false },
    { key: 'providers', hidden: false, wide: false },
    { key: 'users', hidden: false, wide: false },
    { key: 'activity', hidden: false, wide: false },
  ],
}

/** The part of the settings that anyone may see, including before signing in. */
export interface PublicSettings {
  /** The address people are meant to open. */
  address: string
  /** Pages ask for news every few seconds, because connections cannot stay open here. */
  polling: boolean
  brand: SiteSettings['brand'] & { logoUrl: string | null }
  registration: { mode: SiteSettings['registration']['mode']; google: boolean }
  minPasswordLength: number
  passwordResetByEmail: boolean
  googleConnected: boolean
  providers: SiteSettings['providers']
  limits: SiteSettings['limits']
  verification: SiteSettings['verification']
  templateCategories: string[]
  profileFields: ProfileField[]
  nav: SiteSettings['nav']
}

/** Connections only administrators can see. Secrets are reported as saved or not, never sent back. */
export interface PrivateSettings {
  smtp: { host: string; port: number; security: 'tls' | 'starttls' | 'none'; user: string; from: string; hasPassword: boolean; fromEnv: boolean }
  google: { clientId: string; hasSecret: boolean; fromEnv: boolean; redirectUri: string }
  address: { url: string; canChange: boolean }
  /** On shared hosting such as cPanel, where settings are found in other places. */
  hosted: boolean
}
