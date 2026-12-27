import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { GoogleLogoIcon } from '@phosphor-icons/react'
import type { Me } from '@shared/types'
import { api, ApiError } from '@/lib/api'
import { plural } from '@/lib/format'
import { problemText } from '@/lib/problems'
import { setMe } from '@/lib/session'
import { useSite, useTitle } from '@/lib/site'
import { Button, Check, CodeInput, FormProblem, PasswordField, TextField, toast, useForm } from '@/ui'
import { openFlap } from '@/shell/Envelope'
import { AuthCard } from './AuthCard'

type Answer = { me: Me; recoveryCodesLeft?: number } | { challenge: string }

export function useEnter() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  return async (me: Me) => {
    await openFlap()
    setMe(me)
    const next = params.get('next')
    await navigate(next?.startsWith('/') && !next.startsWith('//') ? next : '/mail', { replace: true })
  }
}

export function GoogleButton({ label = 'Continue with Google' }: { label?: string }) {
  return <a className="btn" data-size="l" data-wide href="/api/auth/google/start"><GoogleLogoIcon size={20} weight="bold" />{label}</a>
}

export default function SignIn() {
  useTitle('Sign in')
  const site = useSite()
  const [params, setParams] = useSearchParams()
  // Google sign-ins of people with 2-step verification come back here with the first half done.
  const [challenge, setChallenge] = useState(() => new URLSearchParams(location.hash.slice(1)).get('challenge') ?? '')
  const enter = useEnter()
  const form = useForm({ email: '', password: '', remember: true })
  useEffect(() => {
    if (location.hash.includes('challenge=')) history.replaceState(history.state, '', location.pathname + location.search)
  }, [])
  const problem = form.problem || problemText(params.get('problem'))

  if (challenge) return <SecondStep challenge={challenge} enter={enter} back={(text) => { setChallenge(''); form.setProblem(text) }} />
  const submit = form.submit(async (values) => {
    if (params.has('problem')) setParams((p) => { p.delete('problem'); return p }, { replace: true })
    const answer = await api.post<Answer>('/auth/login', values)
    if ('challenge' in answer) setChallenge(answer.challenge)
    else await enter(answer.me)
  })
  return (
    <AuthCard title="Sign in" intro={site.brand.tagline}>
      {site.googleConnected && (
        <>
          <GoogleButton />
          <div className="or">or with your password</div>
        </>
      )}
      <form className="form" onSubmit={submit} ref={form.ref}>
        <FormProblem>{problem}</FormProblem>
        <TextField label="Email address" type="email" autoComplete="username" inputMode="email" autoFocus {...form.field('email')} />
        <PasswordField label="Password" autoComplete="current-password" {...form.field('password')} />
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <label className="row" style={{ cursor: 'pointer' }}>
            <Check checked={form.values.remember} onChange={(on) => form.set('remember', on)} label="Stay signed in" />
            Stay signed in
          </label>
          <Link className="link" to="/forgot" state={{ email: form.values.email }}>Forgot password?</Link>
        </div>
        <Button type="submit" kind="main" size="l" wide busy={form.busy}>Sign in</Button>
      </form>
      {site.registration.mode !== 'closed' && <p className="auth-foot dim">New here? <Link className="link" to="/register">Create an account</Link></p>}
    </AuthCard>
  )
}

function SecondStep({ challenge, enter, back }: { challenge: string; enter: (me: Me) => Promise<void>; back: (problem: string) => void }) {
  const [recovery, setRecovery] = useState(false)
  const form = useForm({ code: '' })
  const verify = (code: string) =>
    form.submit(async () => {
      try {
        const answer = await api.post<{ me: Me; recoveryCodesLeft?: number }>('/auth/login/verify', { challenge, code })
        await enter(answer.me)
        if (answer.recoveryCodesLeft !== undefined) toast(answer.recoveryCodesLeft ? `You have ${plural(answer.recoveryCodesLeft, 'recovery code')} left.` : 'That was your last recovery code. Make new ones in Settings.', { duration: 9000 })
      } catch (error) {
        if (error instanceof ApiError && error.code === 'challenge_expired') return back(error.message)
        throw error
      }
    })()
  return (
    <AuthCard title="One more step" intro={recovery ? 'Enter one of the recovery codes you saved. Each works once.' : 'Enter the 6-digit code your authenticator app shows now.'}>
      <form className="form" ref={form.ref} onSubmit={(e) => { e.preventDefault(); void verify(form.values.code) }}>
        <FormProblem>{form.problem}</FormProblem>
        {recovery ? (
          <TextField key="recovery" label="Recovery code" autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} {...form.field('code')} />
        ) : (
          <CodeInput key="code" {...form.field('code')} onComplete={(code) => void verify(code)} />
        )}
        <Button type="submit" kind="main" size="l" wide busy={form.busy}>Continue</Button>
      </form>
      <div className="row auth-foot" style={{ justifyContent: 'space-between' }}>
        <button type="button" className="link" onClick={() => { setRecovery(!recovery); form.setValues({ code: '' }) }}>{recovery ? 'Use the app instead' : 'Use a recovery code'}</button>
        <button type="button" className="link" onClick={() => back('')}>Back to sign in</button>
      </div>
    </AuthCard>
  )
}
