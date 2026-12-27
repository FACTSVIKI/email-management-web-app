import { create } from 'zustand'
import { Modal } from '@/ui'

const useShown = create<{ open: boolean }>(() => ({ open: false }))
export const showShortcuts = () => useShown.setState({ open: true })

const GROUPS: [string, [string, string][]][] = [
  ['Anywhere', [['c', 'Write a message'], ['/', 'Search'], ['?', 'Show this list']]],
  ['In a list', [['j', 'Next message'], ['k', 'Previous message'], ['x', 'Select'], ['Shift click', 'Select a range']]],
  ['On a message', [['r', 'Reply'], ['a', 'Reply to all'], ['f', 'Forward'], ['e', 'Archive'], ['#', 'Move to the bin'], ['s', 'Star'], ['u', 'Mark as unread'], ['Ctrl P', 'Print'], ['Esc', 'Close the message']]],
  ['While writing', [['Ctrl Enter', 'Send'], ['Ctrl S', 'Save'], ['Ctrl B, I, U', 'Bold, italic, underline'], ['Ctrl K', 'Add a link']]],
]

export function Shortcuts() {
  const open = useShown((s) => s.open)
  return (
    <Modal open={open} onClose={() => useShown.setState({ open: false })} title="Keyboard shortcuts" width={620}>
      <div className="form-2" style={{ gap: '22px 34px' }}>
        {GROUPS.map(([title, keys]) => (
          <section key={title}>
            <h3 style={{ marginBottom: 6 }}>{title}</h3>
            {keys.map(([key, what]) => (
              <div key={key} className="row" style={{ justifyContent: 'space-between', padding: '5px 0' }}>
                <span className="dim">{what}</span>
                <kbd className="tag" style={{ fontFamily: 'inherit' }}>{key}</kbd>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Modal>
  )
}
