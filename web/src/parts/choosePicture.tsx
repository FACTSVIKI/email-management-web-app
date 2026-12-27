import { GlobeSimpleIcon, SquaresFourIcon, UploadSimpleIcon } from '@phosphor-icons/react'
import { pickFiles, shrinkPicture } from '@/lib/files'
import { contentUrl } from '@/lib/storage'
import { askFor, openMenu, toastError } from '@/ui'
import { pickStored } from './PlacePicker'

/** Three ways to a picture. The first two travel inside the template; one from the web stays where it is. */
export function choosePicture(anchor: Element | { x: number; y: number }, use: (src: string) => void, clear?: () => void) {
  openMenu(anchor, [
    { label: 'From this device', icon: <UploadSimpleIcon size={18} />, onSelect: () => void pickFiles({ accept: 'image/png,image/jpeg,image/gif,image/webp' }).then(async ([f]) => f && use(await shrinkPicture(f))).catch(toastError) },
    {
      label: 'From Files', icon: <SquaresFourIcon size={18} />,
      onSelect: () => void pickStored({ title: 'Choose a picture', action: 'Use picture', many: false, accept: (f) => f.mime.startsWith('image/') }).then(async (files) => {
        if (!files?.[0]) return
        const response = await fetch(contentUrl(files[0]))
        if (!response.ok) throw new Error('That picture could not be opened. Try again.')
        use(await shrinkPicture(await response.blob()))
      }).catch(toastError),
    },
    { label: 'From a web address', icon: <GlobeSimpleIcon size={18} />, onSelect: () => void askFor({ title: 'Picture from the web', action: 'Use picture', input: { label: 'Address of the picture', value: '', placeholder: 'https://' } }).then((url) => url?.trim() && use(/^(https?:|\{\{)/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`)) },
    ...(clear ? ['line' as const, { label: 'Remove picture', danger: true, onSelect: clear }] : []),
  ], { label: 'Picture' })
}
