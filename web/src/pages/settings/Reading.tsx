import { savePreferences, useMe } from '@/lib/session'
import type { Preferences } from '@shared/types'
import { Button, Segments, SwitchRow, toast, toastError } from '@/ui'
import { showShortcuts } from '@/shell/Shortcuts'
import { Section } from '@/parts/Section'

export default function Reading() {
  const { preferences: p } = useMe()
  const save = (changes: Partial<Preferences>) => void savePreferences(changes).catch(toastError)
  const alerts = async (on: boolean) => {
    if (!on) return save({ desktopNotifications: false })
    if (!('Notification' in window)) return toast('This browser can’t show notifications.', { tone: 'bad' })
    const answer = await Notification.requestPermission()
    if (answer === 'granted') save({ desktopNotifications: true })
    else toast('Your browser blocks notifications for this site. Allow them in the browser’s site settings.', { tone: 'bad' })
  }
  return (
    <>
      <Section title="Message list" intro="How much fits on the screen, and where messages open.">
        <div className="form">
          <div className="field">
            <span className="label">Spacing</span>
            <div><Segments label="Spacing" value={p.density} onChange={(density) => save({ density })} options={[{ value: 'comfortable', label: 'Roomy' }, { value: 'compact', label: 'Compact' }]} /></div>
          </div>
          <div className="field">
            <span className="label">Open messages</span>
            <div><Segments label="Open messages" value={p.readingPane} onChange={(readingPane) => save({ readingPane })} options={[{ value: 'right', label: 'Beside the list' }, { value: 'off', label: 'On their own' }]} /></div>
          </div>
        </div>
      </Section>
      <Section title="Pictures in mail" intro="Loading a picture from the internet tells the sender when, and roughly where, you opened the message.">
        <SwitchRow title="Always show pictures" checked={p.remoteImages === 'always'} onChange={(on) => save({ remoteImages: on ? 'always' : 'ask' })}>When this is off, a button in each message shows them.</SwitchRow>
      </Section>
      <Section title="Alerts" intro="For new mail while this app is open in another tab or window.">
        <SwitchRow title="Desktop notifications" checked={p.desktopNotifications} onChange={(on) => void alerts(on)} />
      </Section>
      <Section title="Keyboard" intro="Write, answer, archive and move around without the mouse.">
        <Button onClick={showShortcuts}>Show shortcuts</Button>
      </Section>
    </>
  )
}
