/** An error whose message is written for the person using the app. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'AppError'
  }
}

export const badRequest = (message: string, extra?: Record<string, unknown>) => new AppError(400, 'bad_request', message, extra)
export const unauthorized = (message = 'Sign in to continue.') => new AppError(401, 'signed_out', message)
export const forbidden = (message = 'You don’t have access to that.') => new AppError(403, 'forbidden', message)
export const notFound = (what = 'That item') => new AppError(404, 'not_found', `${what} no longer exists.`)
export const conflict = (message: string, code = 'conflict') => new AppError(409, code, message)
export const invalid = (fields: Record<string, string>, message = 'Check the highlighted fields.') => new AppError(422, 'invalid', message, { fields })
export const tooMany = (seconds: number) =>
  new AppError(429, 'too_many', `Too many attempts. Try again in ${seconds < 90 ? `${Math.max(1, Math.ceil(seconds))} seconds` : `${Math.ceil(seconds / 60)} minutes`}.`, { retryAfter: Math.ceil(seconds) })
/**
 * A mail server, Google or another outside service let us down. 502 and 504 would be the usual answers to that,
 * but services such as Cloudflare put a page of their own in the place of those, and the explanation is lost.
 */
export const FAILED = 424
export const upstream = (message: string, code = 'upstream', extra?: Record<string, unknown>) => new AppError(FAILED, code, message, extra)
