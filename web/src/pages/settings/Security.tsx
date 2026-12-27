import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { CheckCircleIcon, DesktopIcon, DeviceMobileIcon, GoogleLogoIcon } from '@phosphor-icons/react'
import type { Me, SessionInfo } from '@shared/types'
import { api } from '@/lib/api'
import { ago } from '@/lib/format'
import { problemText } from '@/lib/problems'
import { queries } from '@/lib/query'
import { refreshMe, setMe, useMe } from '@/lib/session'
import { useSite } from '@/lib/site'
import { Bones, Button, FormProblem, Modal, NewPassword, Notice, PasswordField, Problem, Tag, TextField, toast, toastError, useForm } from '@/ui'
import { RecoveryCodes, TwoFactorSetup } from '@/pages/auth/TwoFactor'
import { Section } from '@/parts/Section'

type Step = 'setup' | 'off' | 'codes' | null

export default function Security() {
  const me = useMe()
  const google = useSite((s) => s.googleConnected)
  const [params, setParams] = useSearchParams()
  const [problem, setProblem] = useState('')
  const [step, setStep] = useState<Step>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  useEffect(() => {
    if (![...params.keys()].length) return
    if (params.has('problem')) setProblem(problemText(params.get('problem')))
    if (params.has('linked')) {
      void refreshMe()
      toast('You can now sign in with Google.', { tone: 'good' })
    }
    setParams({}, { replace: true })
  }, [params, setParams])
  const close = () => { setStep(null); setCodes(null) }

  return (
    <>
      {problem && <Notice tone="bad">{problem}</Notice>}
      <Section title="Password" intro={me.hasPassword ? 'Changing it signs you out on every other device.' : 'You sign in with Google. Add a password to have a second way in.'}><Password me={me} /></Section>
      <Section title="2-step verification" intro="Besides your password, signing in asks for a code from an app on your phone. Someone who learns your password still can’t get in.">
        {me.twoFactor ? (
          <div className="col" style={{ gap: 14, alignItems: 'flex-start' }}>
            <Tag tone="good" icon={<CheckCircleIcon size={16} weight="fill" />}>On</Tag>
            <div className="row wrap">
              <Button onClick={() => setStep('codes')}>New recovery codes</Button>
              <Button kind="quiet" onClick={() => setStep('off')}>Turn off</Button>
            </div>
          </div>
        ) : (
          <Button kind="main" onClick={() => setStep('setup')}>Turn on 2-step verification</Button>
        )}
      </Section>
      {(google || me.googleLinked) && (
        <Section title="Sign in with Google" intro="Use your Google account instead of the password. This doesn’t connect a mailbox by itself.">
          {me.googleLinked ? (
            <div className="col" style={{ gap: 12, alignItems: 'flex-start' }}>
              <Tag tone="good" icon={<CheckCircleIcon size={16} weight="fill" />}>On</Tag>
              <Button kind="quiet" disabled={!me.hasPassword} onClick={() => void api.post('/auth/google/unlink').then(() => { void refreshMe(); toast('Google sign-in is off.') }, toastError)}>Turn off</Button>
              {!me.hasPassword && <p className="faint small">Set a password first, so that you can still get in.</p>}
            </div>
          ) : (
            <a className="btn" href="/api/auth/google/start?mode=link"><GoogleLogoIcon size={18} weight="bold" />Turn on</a>
          )}
        </Section>
      )}
      <Sessions />
      <Modal open={step === 'setup'} onClose={() => { close(); void refreshMe() }} title="Turn on 2-step verification" width={560}>
        <TwoFactorSetup done={(next) => { setMe(next); close(); toast('2-step verification is on.', { tone: 'good' }) }} />
      </Modal>
      <Modal open={step === 'off'} onClose={close} title="Turn off 2-step verification?">
        <Confirm me={me} text="Your password alone will be enough to sign in." action="Turn off" danger run={async (proof) => { setMe((await api.post<{ me: Me }>('/me/two-factor/disable', proof)).me); close(); toast('2-step verification is off.') }} />
      </Modal>
      <Modal open={step === 'codes'} onClose={close} title="New recovery codes" width={520}>
        {codes ? <RecoveryCodes codes={codes} done={close} /> : <Confirm me={me} text="The codes you saved before stop working." action="Make new codes" run={async (proof) => setCodes((await api.post<{ recoveryCodes: string[] }>('/me/two-factor/recovery-codes', proof)).recoveryCodes)} />}
      </Modal>
    </>
  )
}

function Password({ me }: { me: Me }) {
  const form = useForm({ current: '', next: '' })
  return (
    <form
      className="form" ref={form.ref}
      onSubmit={form.submit(async (v) => {
        setMe((await api.post<{ me: Me }>('/me/password', v)).me)
        form.setValues({ current: '', next: '' })
        void queries.invalidateQueries({ queryKey: ['sessions'] })
        toast('Your new password is set.', { tone: 'good' })
      })}
    >
      <FormProblem>{form.problem}</FormProblem>
      <input type="email" autoComplete="username" value={me.email} readOnly hidden />
      {me.hasPassword && <PasswordField label="Current password" autoComplete="current-password" {...form.field('current')} />}
      <NewPassword label="New password" {...form.field('next')} name="next" />
      <Button type="submit" busy={form.busy} disabled={!form.values.next} style={{ alignSelf: 'flex-start' }}>{me.hasPassword ? 'Change password' : 'Set password'}</Button>
    </form>
  )
}

/** Asks for the password again, or for a code when the account has none. */
function Confirm({ me, text, action, danger, run }: { me: Me; text: string; action: string; danger?: boolean; run: (proof: { password?: string; code?: string }) => Promise<void> }) {
  const form = useForm({ password: '', code: '' })
  return (
    <form className="form" ref={form.ref} onSubmit={form.submit((v) => run(me.hasPassword ? { password: v.password } : { code: v.code }))}>
      <FormProblem>{form.problem}</FormProblem>
      <p className="dim">{text}</p>
      {me.hasPassword ? <PasswordField label="Your password" autoComplete="current-password" {...form.field('password')} /> : <TextField label="Code from your authenticator app" inputMode="numeric" autoComplete="one-time-code" {...form.field('code')} />}
      <Button type="submit" kind={danger ? 'danger' : 'main'} busy={form.busy} style={{ alignSelf: 'flex-end' }}>{action}</Button>
    </form>
  )
}

function Sessions() {
  const { data, error, refetch } = useQuery({ queryKey: ['sessions'], queryFn: () => api.get<SessionInfo[]>('/me/sessions') })
  const end = async (path: string, all: boolean) => {
    try {
      await (all ? api.post(path) : api.delete(path))
      await refetch()
      toast(all ? 'Signed out everywhere else.' : 'That device is signed out.')
    } catch (e) {
      toastError(e)
    }
  }
  return (
    <Section title="Where you’re signed in" intro="Sign out a device you no longer use or don’t recognize.">
      {error ? (
        <Problem error={error} retry={() => void refetch()} />
      ) : !data ? (
        <Bones rows={3} height={44} />
      ) : (
        <div className="col" style={{ gap: 4 }}>
          {data.map((s) => {
            const Mark = /phone|android|ipad|ios/i.test(s.device) ? DeviceMobileIcon : DesktopIcon
            return (
              <div key={s.id} className="row line-item">
                <Mark size={24} />
                <div className="col grow">
                  <span className="cut">{s.device}</span>
                  <span className="faint small">{s.current ? 'This device' : `Last used ${ago(s.lastSeenAt)}`}{s.ip && `, ${s.ip}`}</span>
                </div>
                {!s.current && <Button size="s" kind="quiet" onClick={() => void end(`/me/sessions/${s.id}`, false)}>Sign out</Button>}
              </div>
            )
          })}
          {data.length > 1 && <Button style={{ alignSelf: 'flex-start', marginTop: 10 }} onClick={() => void end('/me/sessions/end-others', true)}>Sign out everywhere else</Button>}
        </div>
      )}
    </Section>
  )
}
