import { fromHex, isPlain, toHex } from '@shared/transport'

/** Text that someone typed, as it stands in the address of a page. Anything but a plain word would get a reload refused by some firewalls. */
export const intoAddress = (text: string): string => (isPlain(text) && !text.startsWith('_') ? text : `_${toHex(text)}`)
export const fromAddress = (value: string | null): string => (value?.startsWith('_') ? fromHex(value.slice(1)) : (value ?? ''))
