import { useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { EnvelopeOpenIcon, LinkBreakIcon, LockKeyIcon } from '@phosphor-icons/react'
import { api } from '@/lib/api'
import { useSite, useTitle } from '@/lib/site'
import { Button, Empty, FormProblem, LinkButton, Loading, NewPassword, Problem, TextField, toast, useForm } from '@/ui'
import { AuthCard } from './AuthCard'

export default function Forgot() {
  useTitle('Reset your password')
  const byEmail = useSite((s) => s.passwordResetByEmail)
  const [sentTo, setSentTo] = useState('')
  // Whoever typed an address on the sign-in page already does not have to do it again.
  const typed = (useLocation().state as { email?: string } | null)?.email ?? ''
  const form = useForm({ email: typed })
  if (!byEmail)
    return (
      <AuthCard title="Reset your password">
        <Empty icon={<LockKeyIcon size={36} />} title="Ask your administrator" action={<LinkButton to="/sign-in">Back to sign in</LinkButton>}>
          This site can’t send reset emails yet. Your administrator can give you a new password or a reset link.
        </Empty>
      </AuthCard>
    )
  if (sentTo)
    return (
      <AuthCard title="Check your email">
        <Empty icon={<EnvelopeOpenIcon size={36} />} title={`Sent to ${sentTo}`} action={<LinkButton to="/sign-in">Back to sign in</LinkButton>}>
          If there is an account with this address, a link to choose a new password is on its way. It works for one hour.
        </Empty>
      </AuthCard>
    )
  return (
    <AuthCard title="Reset your password" intro="Enter the address you sign in with. We’ll send you a link to choose a new password.">
      <form className="form" ref={form.ref} onSubmit={form.submit(async (values) => { await api.post('/auth/forgot', values); setSentTo(values.email.trim()) })}>
        <FormProblem>{form.problem}</FormProblem>
        <TextField label="Email address" type="email" autoComplete="username" autoFocus {...form.field('email')} />
        <Button type="submit" kind="main" size="l" wide busy={form.busy}>Send the link</Button>
      </form>
      <p className="auth-foot"><Link className="link" to="/sign-in">Back to sign in</Link></p>
    </AuthCard>
  )
}

export function Reset() {
  useTitle('Choose a new password')
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const check = useQuery({ queryKey: ['reset', token], queryFn: () => api.get<{ valid: boolean; email: string | null }>(`/auth/reset/${encodeURIComponent(token)}`), staleTime: Infinity })
  const form = useForm({ password: '' })
  if (check.isPending) return <AuthCard title="Choose a new password"><Loading /></AuthCard>
  if (check.error) return <AuthCard title="Choose a new password"><Problem error={check.error} retry={() => void check.refetch()} /></AuthCard>
  if (!check.data.valid)
    return (
      <AuthCard title="Choose a new password">
        <Empty icon={<LinkBreakIcon size={36} />} title="This link no longer works" action={<LinkButton kind="main" to="/forgot">Get a new link</LinkButton>}>
          Reset links work once, and only for a limited time.
        </Empty>
      </AuthCard>
    )
  return (
    <AuthCard title="Choose a new password" intro={`For ${check.data.email}`}>
      <form
        className="form" ref={form.ref}
        onSubmit={form.submit(async (values) => {
          await api.post('/auth/reset', { token, ...values })
          toast('Your new password is set. Sign in with it now.', { tone: 'good' })
          await navigate('/sign-in', { replace: true })
        })}
      >
        <FormProblem>{form.problem}</FormProblem>
        <input type="email" autoComplete="username" value={check.data.email ?? ''} readOnly hidden />
        <NewPassword label="New password" autoFocus {...form.field('password')} />
        <Button type="submit" kind="main" size="l" wide busy={form.busy}>Save password</Button>
      </form>
    </AuthCard>
  )
}
