// The passwords that turn up first in every leaked list.
const COMMON = new Set(['password', 'password1', 'password12', 'password123', 'password1234', 'passw0rd', '1234567890', '12345678910', '123456789', '12345678', '0123456789', 'qwertyuiop', 'qwerty1234', 'qwerty12345', 'iloveyou12', 'abcdefghij', 'abcd123456', 'letmein1234', 'welcome1234', 'admin12345', 'administrator', 'changeme123', '1q2w3e4r5t', 'q1w2e3r4t5'])

/** What is wrong with a new password, if anything. */
export function passwordProblem(password: string, min: number, email = ''): string | null {
  const lower = password.toLowerCase()
  if (password.length < min) return `Use at least ${min} characters.`
  if (password.length > 200) return 'Use 200 characters or fewer.'
  if (COMMON.has(lower) || new Set(password).size < 4) return 'That password is easy to guess. Try a few unrelated words.'
  if (email && [email.toLowerCase(), email.split('@')[0]!.toLowerCase()].includes(lower)) return 'Don’t use your email address as your password.'
  return null
}
