import { CheckCircleIcon, CopyIcon } from '@phosphor-icons/react'
import type { Reach } from '@shared/types'
import { copyText } from '@/lib/files'
import { Button, Notice, toast } from '@/ui'

type Service = Reach['services'][number]
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0])

function letter(services: Service[], receiving: Service[], sending: Service[]): string {
  return [
    'Hello,',
    `my website ${location.hostname} is a mail app. It has to connect to the mail servers of ${list(services.map((s) => s.name))}, but your server does not let it.`,
    ['Please allow outgoing connections for my account:', receiving.length && `- port 993 to ${list(receiving.map((s) => s.imap))}`, sending.length && `- ports 465 and 587 to ${list(sending.map((s) => s.smtp))}`].filter(Boolean).join('\n'),
    ['These settings usually stop them:', sending.length && '- "SMTP Restrictions" in WHM\n- SMTP_BLOCK in the CSF firewall (SMTP_ALLOWUSER lets a single account through)', '- ports that are missing from TCP_OUT in the CSF firewall'].filter(Boolean).join('\n'),
    'Thank you!',
  ].join('\n\n')
}

/** Whether mail gets out of this server, and what to ask the hosting company for if it doesn't. */
export function ReachResult({ reach }: { reach: Reach }) {
  if (reach.ok) return <Notice icon={<CheckCircleIcon size={20} weight="fill" color="var(--good)" />}>This server can reach Gmail, Yahoo and Yandex.</Notice>
  const closed = reach.services.filter((s) => !s.receives || !s.sends)
  const [receiving, sending] = [closed.filter((s) => !s.receives), closed.filter((s) => !s.sends)]
  const names = (services: Service[]) => list(services.map((s) => s.name))
  const text = letter(closed, receiving, sending)
  return (
    <div className="form">
      <Notice tone="warn">
        <strong>{closed.length === reach.services.length ? 'Your hosting company blocks connections to other mail services.' : `This server can’t reach ${names(closed)}.`}</strong>
        {receiving.length > 0 && <p>Mail from {names(receiving)} can’t be fetched.</p>}
        {sending.length > 0 && <p>Mail can’t be sent through {names(sending)}.</p>}
        {reach.replaced && <p>Another server answers in their place.</p>}
        <p>{closed.length === reach.services.length ? 'Until that is allowed, only mailboxes on this same server work.' : 'The other services can be reached.'} Send your hosting company this message:</p>
      </Notice>
      <div className="letter">{text}</div>
      <Button icon={<CopyIcon size={18} />} style={{ alignSelf: 'flex-start' }} onClick={() => void copyText(text).then((ok) => ok && toast('Copied. Paste it into a support ticket.'))}>Copy the message</Button>
    </div>
  )
}
