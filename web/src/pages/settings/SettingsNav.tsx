import { useLocation } from 'react-router'
import { AtIcon, BookOpenIcon, ShieldCheckIcon, UserIcon, type Icon } from '@phosphor-icons/react'
import { SideItem } from '@/shell/SideItem'

export const SETTINGS: { key: string; label: string; Mark: Icon }[] = [
  { key: 'profile', label: 'Profile', Mark: UserIcon },
  { key: 'mailboxes', label: 'Mailboxes', Mark: AtIcon },
  { key: 'security', label: 'Sign-in and security', Mark: ShieldCheckIcon },
  { key: 'reading', label: 'Reading and alerts', Mark: BookOpenIcon },
]

export function SettingsNav() {
  const now = useLocation().pathname.split('/')[2] || 'profile'
  return SETTINGS.map(({ key, label, Mark }) => <SideItem key={key} to={`/settings/${key}`} group="settings" on={now === key} label={label} icon={<Mark size={19} weight={now === key ? 'fill' : 'regular'} />} />)
}
