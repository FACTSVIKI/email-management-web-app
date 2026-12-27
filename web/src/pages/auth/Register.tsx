import { useState } from 'react'
import { Link } from 'react-router'
import { HourglassMediumIcon, UserPlusIcon } from '@phosphor-icons/react'
import type { Me } from '@shared/types'
import { api } from '@/lib/api'
import { useSite, useTitle } from '@/lib/site'
import { Button, Empty, FormProblem, LinkButton, NewPassword, TextField, useForm } from '@/ui'
import { AuthCard } from './AuthCard'
import { CustomFields } from './CustomFields'
import { GoogleButton, useEnter } from './SignIn'

export default function Register() {
  useTitle('Create an account')
  const site = useSite()
  const enter = useEnter()
  const [waiting, setWaiting] = useState(false)
  const form = useForm<{ name: string; email: string; password: string; customFields: Record<string, string> }>({ name: '', email: '', password: '', customFields: {} })
  const extra = site.profileFields.filter((f) => f.onSignUp)

  if (waiting)
    return (
      <AuthCard title="Almost there">
        <Empty icon={<HourglassMediumIcon size={36} />} title="Waiting for approval" action={<LinkButton to="/sign-in">Back to sign in</LinkButton>}>
          An administrator has to approve your account first. After that, sign in with the password you just chose.
        </Empty>
      </AuthCard>
    )
  if (site.registration.mode === 'closed')
    return (
      <AuthCard title="Create an account">
        <Empty icon={<UserPlusIcon size={36} />} title="Ask your administrator" action={<LinkButton to="/sign-in">Back to sign in</LinkButton>}>
          On this site, accounts are created by an administrator.
        </Empty>
      </AuthCard>
    )
  return (
    <AuthCard title="Create an account" intro="You can add your Gmail, Yahoo, Yandex and other mailboxes right after this." wide={extra.length > 1}>
      {site.registration.google && (
        <>
          <GoogleButton label="Sign up with Google" />
          <div className="or">or with an email address</div>
        </>
      )}
      <form
        className="form" ref={form.ref}
        onSubmit={form.submit(async (values) => {
          const answer = await api.post<{ me: Me } | { pending: true }>('/auth/register', values)
          if ('pending' in answer) setWaiting(true)
          else await enter(answer.me)
        })}
      >
        <FormProblem>{form.problem}</FormProblem>
        <TextField label="Your name" autoComplete="name" autoFocus {...form.field('name')} />
        <TextField label="Email address" type="email" autoComplete="email" inputMode="email" {...form.field('email')} />
        <NewPassword {...form.field('password')} />
        {extra.length > 0 && <CustomFields fields={extra} values={form.values.customFields} onChange={(v) => form.set('customFields', v)} errorOf={form.errorOf} />}
        <Button type="submit" kind="main" size="l" wide busy={form.busy}>Create account</Button>
      </form>
      <p className="auth-foot dim">Already have one? <Link className="link" to="/sign-in">Sign in</Link></p>
    </AuthCard>
  )
}
