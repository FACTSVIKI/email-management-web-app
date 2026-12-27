import { BracketsCurlyIcon } from '@phosphor-icons/react'
import { askFor, IconButton, openMenu } from '@/ui'

const COMMON = [['First name', 'first_name'], ['Full name', 'full_name'], ['Email address', 'email'], ['Company', 'company'], ['Date', 'date'], ['My name', 'my_name']] as const

/** Blanks are written as {{name}} and filled in when the template is used. */
export function BlankButton({ insert }: { insert: (text: string) => void }) {
  const own = async () => {
    const name = await askFor({ title: 'Add a blank', action: 'Add', input: { label: 'What goes there', value: '', placeholder: 'Order number', hint: 'You are asked for it each time you use the template.' } })
    const key = name?.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '')
    if (key) insert(`{{${key}}}`)
  }
  return (
    <IconButton
      label="Add a blank to fill in" aria-haspopup="menu"
      onClick={(e) => openMenu(e.currentTarget, [{ title: 'Filled in when you use it' }, ...COMMON.map(([label, key]) => ({ label, onSelect: () => insert(`{{${key}}}`) })), 'line', { label: 'Something else', onSelect: () => void own() }], { label: 'Blanks' })}
    >
      <BracketsCurlyIcon size={18} />
    </IconButton>
  )
}
