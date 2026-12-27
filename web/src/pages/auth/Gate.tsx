import type { Me } from '@shared/types'
import { api } from '@/lib/api'
import { setMe, signOut } from '@/lib/session'
import { useTitle } from '@/lib/site'
import { Button, FormProblem, NewPassword, PasswordField, toast, useForm } from '@/ui'
import { AuthCard } from './AuthCard'
import { TwoFactorSetup } from './TwoFactor'

/** Something has to be done before the app opens: a new password, or 2-step verification. */
export default function Gate({ me }: { me: Me }) {
  useTitle(me.gate === 'password' ? 'Choose a new password' : 'Turn on 2-step verification')
  const leave = <p className="auth-foot"><button type="button" className="link" onClick={() => void signOut()}>Sign out</button></p>
  if (me.gate === 'two_factor')
    return (
      <AuthCard title="Protect your account" intro="Your administrator requires 2-step verification. It takes a minute." wide>
        <TwoFactorSetup done={(next) => setMe(next)} />
        {leave}
      </AuthCard>
    )
  return <ChooseOwn me={me} leave={leave} />
}

function ChooseOwn({ me, leave }: { me: Me; leave: React.ReactNode }) {
  const form = useForm({ current: '', next: '' })
  return (
    <AuthCard title="Choose your own password" intro={`Hi ${me.name}. You signed in with a password that someone else made. Replace it with one only you know.`}>
      <form
        className="form" ref={form.ref}
        onSubmit={form.submit(async (values) => {
          setMe((await api.post<{ me: Me }>('/me/password', values)).me)
          toast('Your new password is set.', { tone: 'good' })
        })}
      >
        <FormProblem>{form.problem}</FormProblem>
        <input type="email" autoComplete="username" value={me.email} readOnly hidden />
        <PasswordField label="The password you just used" autoComplete="current-password" autoFocus {...form.field('current')} />
        <NewPassword label="New password" {...form.field('next')} name="next" />
        <Button type="submit" kind="main" size="l" wide busy={form.busy}>Save and continue</Button>
      </form>
      {leave}
    </AuthCard>
  )
}
