import { toast } from '@/ui'
import { useMe } from '@/lib/session'
import { firstName } from '@/lib/format'
import { ConnectMailbox } from '@/parts/ConnectMailbox'

/** What a new person sees instead of an empty inbox. */
export function FirstMailbox() {
  const me = useMe()
  return (
    <div className="scroll">
      <div className="first">
        <h2>Hi {firstName(me.name)}, connect your first mailbox</h2>
        <p className="dim">Mail from every address you add arrives in one inbox, and you can send from each of them. Your mail stays where it is; this app signs in for you.</p>
        <ConnectMailbox start={me.email} done={(account) => toast(`${account.email} is connected. Your mail is loading.`, { tone: 'good' })} />
      </div>
    </div>
  )
}
