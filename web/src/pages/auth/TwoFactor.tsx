import { useEffect, useState } from 'react'
import { CopyIcon, DownloadSimpleIcon } from '@phosphor-icons/react'
import type { Me } from '@shared/types'
import { api } from '@/lib/api'
import { copyText, downloadBlob } from '@/lib/files'
import { site } from '@/lib/site'
import { Bones, Button, CodeInput, FormProblem, toast, useForm } from '@/ui'

interface Setup { secret: string; url: string; qr: string }

/** Pairs an authenticator app, then shows the recovery codes once. `done` runs after those are put away. */
export function TwoFactorSetup({ done }: { done: (me: Me) => void }) {
  const [setup, setSetup] = useState<Setup | null>(null)
  const [finished, setFinished] = useState<{ me: Me; recoveryCodes: string[] } | null>(null)
  const form = useForm({ code: '' })
  const { setProblem } = form
  useEffect(() => {
    let gone = false
    api.post<Setup>('/me/two-factor/setup').then((s) => !gone && setSetup(s), (e: Error) => !gone && setProblem(e.message))
    return () => {
      gone = true
    }
  // The setup is made once per visit; asking again would replace the secret that was just scanned.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (finished) return <RecoveryCodes codes={finished.recoveryCodes} done={() => done(finished.me)} />
  const enable = (code: string) => form.submit(async () => setFinished(await api.post('/me/two-factor/enable', { code })))()
  return (
    <form className="form" ref={form.ref} onSubmit={(e) => { e.preventDefault(); void enable(form.values.code) }}>
      <FormProblem>{form.problem}</FormProblem>
      {!setup ? (
        !form.problem && <Bones rows={4} />
      ) : (
        <>
          <div className="row wrap" style={{ gap: 18, alignItems: 'flex-start' }}>
            <div className="qr" role="img" aria-label="QR code for your authenticator app" dangerouslySetInnerHTML={{ __html: setup.qr }} />
            <div className="col grow" style={{ gap: 9, minWidth: 180 }}>
              <p className="dim">Scan this with an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password.</p>
              <p className="dim">Can’t scan it? <a className="link" href={setup.url}>Open the app on this device</a> or type this key:</p>
              <button type="button" className="notice num" style={{ textAlign: 'left', wordBreak: 'break-word' }} data-tip="Copy" onClick={() => void copyText(setup.secret.replace(/\s/g, '')).then((ok) => ok && toast('Key copied.'))}>
                <span className="grow">{setup.secret}</span>
                <CopyIcon size={18} />
              </button>
            </div>
          </div>
          <CodeInput {...form.field('code')} label="Then enter the code it shows" onComplete={(code) => void enable(code)} />
          <Button type="submit" kind="main" busy={form.busy}>Turn on 2-step verification</Button>
        </>
      )}
    </form>
  )
}

export function RecoveryCodes({ codes, done }: { codes: string[]; done: () => void }) {
  const text = codes.join('\n')
  const name = site().brand.name
  return (
    <div className="form">
      <p className="dim">Keep these recovery codes somewhere safe. If you lose your phone, each one gets you in once. They are not shown again.</p>
      <div className="codes">{codes.map((c) => <span key={c}>{c}</span>)}</div>
      <div className="row wrap">
        <Button icon={<CopyIcon size={18} />} onClick={() => void copyText(text).then((ok) => ok && toast('Codes copied.'))}>Copy</Button>
        <Button icon={<DownloadSimpleIcon size={18} />} onClick={() => downloadBlob(new Blob([`${name} recovery codes\nEach code works once.\n\n${text}\n`], { type: 'text/plain' }), `${name.toLowerCase().replace(/\W+/g, '-')}-recovery-codes.txt`)}>Download</Button>
        <Button kind="main" className="end" onClick={done}>I’ve saved them</Button>
      </div>
    </div>
  )
}
