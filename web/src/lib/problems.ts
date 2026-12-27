/** What went wrong when the server sends someone back here, usually after a visit to Google. */
const PROBLEMS: Record<string, string> = {
  pending: 'Your account is waiting for an administrator to approve it.',
  suspended: 'This account has been suspended. Contact your administrator.',
  forbidden: 'New accounts are created by an administrator on this site.',
  google_off: 'Signing in with Google isn’t set up on this site yet.',
  google_expired: 'That Google sign-in took too long. Try again.',
  google_cancelled: 'You closed the Google window before finishing.',
  google_existing: 'There is already an account with that address. Sign in with your password, then turn on Google sign-in under Settings, Security.',
  google_scopes: 'Google didn’t share access to your mail. Try again and tick the box for Gmail on Google’s page.',
  google_taken: 'That Google account already signs in to a different account here.',
  google_failed: 'Google sign-in did not work. Try again in a moment.',
  conflict: 'You have reached the number of mailboxes allowed for one person.',
  account_exists: 'That mailbox is already connected.',
}
export const problemText = (code: string | null): string => (code ? (PROBLEMS[code] ?? 'That did not work. Try again.') : '')
