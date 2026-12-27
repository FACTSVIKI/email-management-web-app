import { invalid } from '../lib/errors.ts'
import { passwordProblem } from '../lib/password-rules.ts'
import { settings } from '../lib/settings.ts'

export function checkNewPassword(password: string, about: { email?: string; name?: string } = {}, field = 'password'): void {
  const problem = passwordProblem(password, settings().security.minPasswordLength, about.email)
  if (problem) throw invalid({ [field]: problem })
}
