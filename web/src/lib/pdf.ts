import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

/** Fonts, character maps and picture decoders are copied next to the app when it is built. */
const DATA = { cMapUrl: '/pdf/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdf/standard_fonts/', wasmUrl: '/pdf/wasm/', iccUrl: '/pdf/iccs/' }

export async function openPdf(source: string | Uint8Array, askPassword?: (again: boolean) => Promise<string | null>): Promise<PDFDocumentProxy> {
  // The library takes over the bytes it is given, so it gets a copy.
  const task = pdfjs.getDocument({ ...DATA, ...(typeof source === 'string' ? { url: source } : { data: source.slice() }), verbosity: 0 })
  task.onPassword = async (update: (password: string) => void, reason: number) => {
    const password = askPassword ? await askPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD) : null
    if (password === null) void task.destroy()
    else update(password)
  }
  try {
    return await task.promise
  } catch (error) {
    const name = (error as Error).name
    if (name === 'InvalidPDFException') throw new Error('This PDF is damaged and can’t be opened.')
    if (/destroy/i.test((error as Error).message) || name === 'PasswordException') throw new Error('This PDF is protected by a password.')
    throw new Error('This PDF could not be opened. Try again.')
  }
}

const running = new WeakMap<HTMLCanvasElement, { cancel(): void }>()

/** Draws one page into a canvas, sharp on dense screens. Starting again on the same canvas stops the drawing before. */
export async function drawPage(page: PDFPageProxy, canvas: HTMLCanvasElement, width: number, options: { rotation?: number; density?: number } = {}): Promise<void> {
  running.get(canvas)?.cancel()
  const rotation = (page.rotate + (options.rotation ?? 0)) % 360
  const flat = page.getViewport({ scale: 1, rotation })
  const density = options.density ?? Math.min(2, devicePixelRatio || 1)
  const viewport = page.getViewport({ scale: (width / flat.width) * density, rotation })
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  const task = page.render({ canvas, viewport })
  running.set(canvas, task)
  try {
    await task.promise
  } catch (error) {
    if ((error as Error).name !== 'RenderingCancelledException') throw error
  } finally {
    if (running.get(canvas) === task) running.delete(canvas)
  }
}

export type { PDFDocumentProxy, PDFPageProxy }
