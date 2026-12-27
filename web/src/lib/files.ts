/** Small helpers for handing files to the person and taking them back. */

export function download(url: string, name = '') {
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(link)
  link.click()
  link.remove()
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  download(url, name)
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export function pickFiles(options: { accept?: string; multiple?: boolean } = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: options.accept ?? '', multiple: Boolean(options.multiple) })
    input.addEventListener('change', () => resolve([...(input.files ?? [])]))
    input.addEventListener('cancel', () => resolve([]))
    input.click()
  })
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Without https the clipboard is closed to pages; the old way still works there.
    const area = Object.assign(document.createElement('textarea'), { value: text })
    area.style.cssText = 'position:fixed;opacity:0'
    document.body.append(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('This picture could not be opened.'))
    image.src = url
  })
}

export const canvasBlob = (canvas: HTMLCanvasElement, type: string, quality = 0.92): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture is too large for this browser to save.'))), type, quality))

/** Cuts the middle out of a photo, for a profile. What else is in the file, such as the place it was taken at, stays here. */
export async function squarePhoto(file: File, side = 512): Promise<File> {
  const url = URL.createObjectURL(file)
  try {
    const image = await loadImage(url)
    const part = Math.min(image.naturalWidth, image.naturalHeight)
    const canvas = Object.assign(document.createElement('canvas'), { width: side, height: side })
    const context = canvas.getContext('2d')!
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, (image.naturalWidth - part) / 2, (image.naturalHeight - part) / 2, part, part, 0, 0, side, side)
    const picture = await canvasBlob(canvas, 'image/webp')
    return new File([picture], 'photo', { type: picture.type })
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Makes a picture small enough to travel inside a template, as a data address. */
export async function shrinkPicture(file: Blob, widest = 1200): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const image = await loadImage(url)
    const asData = () => new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => reject(new Error('This picture could not be opened.'))
      reader.readAsDataURL(file)
    })
    // Animations would lose their movement, and small files gain nothing.
    if (file.type === 'image/gif' || (image.naturalWidth <= widest && file.size < 180_000 && /png|jpe?g|webp/.test(file.type))) return await asData()
    const scale = Math.min(1, widest / image.naturalWidth)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const png = file.type === 'image/png' && hasClearPixels(context, canvas)
    return canvas.toDataURL(png ? 'image/png' : 'image/jpeg', 0.84)
  } finally {
    URL.revokeObjectURL(url)
  }
}

function hasClearPixels(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement): boolean {
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  for (let i = 3; i < data.length; i += 4 * 7) if (data[i]! < 250) return true
  return false
}
