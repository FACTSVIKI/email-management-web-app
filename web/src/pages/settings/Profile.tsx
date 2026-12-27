import { useState } from 'react'
import { useNavigate } from 'react-router'
import { CameraIcon } from '@phosphor-icons/react'
import type { Me } from '@shared/types'
import { api, formOf } from '@/lib/api'
import { pickFiles, squarePhoto } from '@/lib/files'
import { queries } from '@/lib/query'
import { setMe, useMe } from '@/lib/session'
import { useSite } from '@/lib/site'
import { Avatar, Button, FormProblem, Modal, PasswordField, TextField, toast, toastError, useForm } from '@/ui'
import { CustomFields } from '@/pages/auth/CustomFields'
import { Section } from '@/parts/Section'

export default function Profile() {
  const me = useMe()
  const fields = useSite((s) => s.profileFields)
  const [picture, setPicture] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const form = useForm({ name: me.name, email: me.email, password: '', customFields: me.customFields })
  const { values } = form
  const moved = values.email.trim().toLowerCase() !== me.email
  const changed = moved || values.name !== me.name || JSON.stringify(values.customFields) !== JSON.stringify(me.customFields)

  const choose = async () => {
    const [file] = await pickFiles({ accept: 'image/*' })
    if (!file) return
    setPicture(true)
    await squarePhoto(file).then((photo) => api.post<{ me: Me }>('/me/avatar', formOf({ file: photo }))).then((r) => setMe(r.me), toastError)
    setPicture(false)
  }
  return (
    <>
      <Section title="You" intro="Your name goes on mail you send, unless a mailbox has a name of its own.">
        <div className="row" style={{ gap: 16, marginBottom: 20 }}>
          <Avatar name={me.name} src={me.avatar} size={72} />
          <div className="row wrap">
            <Button size="s" icon={<CameraIcon size={17} />} busy={picture} onClick={() => void choose()}>{me.avatar ? 'Change picture' : 'Add a picture'}</Button>
            {me.avatar && <Button size="s" kind="quiet" onClick={() => void api.delete<{ me: Me }>('/me/avatar').then((r) => setMe(r.me), toastError)}>Remove</Button>}
          </div>
        </div>
        <form
          className="form" ref={form.ref}
          onSubmit={form.submit(async (v) => {
            const { me: next } = await api.patch<{ me: Me }>('/me', { name: v.name, customFields: v.customFields, ...(moved ? { email: v.email, password: v.password } : {}) })
            setMe(next)
            form.setValues({ name: next.name, email: next.email, password: '', customFields: next.customFields })
            toast('Profile saved.', { tone: 'good' })
          })}
        >
          <FormProblem>{form.problem}</FormProblem>
          <TextField label="Name" autoComplete="name" {...form.field('name')} />
          <TextField label="Sign-in address" type="email" autoComplete="email" {...form.field('email')} hint="You sign in to this app with it. Your mailboxes are separate." />
          {moved && me.hasPassword && <PasswordField label="Your password, to confirm the new address" autoComplete="current-password" {...form.field('password')} />}
          <CustomFields fields={fields} values={values.customFields} onChange={(v) => form.set('customFields', v)} errorOf={form.errorOf} />
          <Button type="submit" kind="main" busy={form.busy} disabled={!changed} style={{ alignSelf: 'flex-start' }}>Save profile</Button>
        </form>
      </Section>
      <Section title="Leave" intro="Deletes your account here with its templates, drafts and saved sign-ins. Your mail and files stay at Gmail, Yahoo, Yandex or your own provider.">
        <Button onClick={() => setLeaving(true)}>Delete my account</Button>
      </Section>
      <Modal open={leaving} onClose={() => setLeaving(false)} title="Delete your account?"><Leave me={me} close={() => setLeaving(false)} /></Modal>
    </>
  )
}

function Leave({ me, close }: { me: Me; close: () => void }) {
  const navigate = useNavigate()
  const form = useForm({ email: '', password: '', code: '' })
  return (
    <form
      className="form" ref={form.ref}
      onSubmit={form.submit(async (v) => {
        await api.post('/me/delete', v)
        queries.clear()
        setMe(null)
        void navigate('/sign-in', { replace: true })
        toast('Your account is deleted.')
      })}
    >
      <FormProblem>{form.problem}</FormProblem>
      <p className="dim">This can’t be undone. Connected mailboxes are signed out, and their mail stays where it is.</p>
      <TextField label={`Type ${me.email} to confirm`} autoComplete="off" autoCapitalize="none" {...form.field('email')} />
      {me.hasPassword ? <PasswordField label="Your password" autoComplete="current-password" {...form.field('password')} /> : me.twoFactor && <TextField label="Code from your authenticator app" inputMode="numeric" autoComplete="one-time-code" {...form.field('code')} />}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <Button kind="quiet" onClick={close}>Keep my account</Button>
        <Button type="submit" kind="danger" busy={form.busy}>Delete account</Button>
      </div>
    </form>
  )
}
