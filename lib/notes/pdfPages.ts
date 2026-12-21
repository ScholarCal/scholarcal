/**
 * Rendering a PDF's pages to images, in the browser.
 *
 * Excalidraw draws shapes, not documents, so annotating a worksheet means
 * turning its pages into images and placing them as a locked backdrop. This
 * does the rendering; `pdfPagesToElements` in `drawing.ts` does the placing.
 *
 * `pdfjs-dist` is already a dependency, used server-side to read schedule PDFs
 * (`lib/scheduleImport/parseWeeklyGridPdf.ts`). The same `isEvalSupported:
 * false` hardening applies here and matters more: this runs a document the user
 * chose in their own session.
 *
 * The library is imported lazily. It is about half a megabyte, and a note that
 * never opens the drawing tab should not pay for it.
 */

/** Rendering above this makes multi-page documents very slow for no visible gain. */
const MAX_RENDER_WIDTH = 1400
/** A worksheet is a handful of pages; a textbook is not what this is for. */
export const MAX_PDF_PAGES = 30

export type RenderedPdfPage = {
  pageNumber: number
  blob: Blob
  width: number
  height: number
}

export class PdfRenderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PdfRenderError'
  }
}

async function loadPdfjs() {
  const pdfjs = await import('pdfjs-dist')
  // Without a worker the main thread blocks on every page. The bundled worker
  // is referenced through the same module graph so it is versioned with the
  // library rather than pinned to a CDN copy that can drift.
  const worker = await import('pdfjs-dist/build/pdf.worker.mjs?url' as string).catch(() => null)
  if (worker && 'default' in worker) {
    pdfjs.GlobalWorkerOptions.workerSrc = (worker as { default: string }).default
  }
  return pdfjs
}

/**
 * Every page of a PDF, as a PNG blob.
 *
 * `onProgress` fires per page: a ten-page render takes long enough that silence
 * reads as a hang.
 */
export async function renderPdfToImages(
  file: File | ArrayBuffer,
  options: { onProgress?: (done: number, total: number) => void } = {},
): Promise<RenderedPdfPage[]> {
  const pdfjs = await loadPdfjs()
  const data = file instanceof ArrayBuffer ? file : await file.arrayBuffer()

  let document
  try {
    document = await pdfjs.getDocument({
      data: new Uint8Array(data),
      // Matches the server-side call site: never evaluate script out of a
      // document the user handed us.
      isEvalSupported: false,
    }).promise
  } catch {
    throw new PdfRenderError('That file could not be read as a PDF.')
  }

  if (document.numPages > MAX_PDF_PAGES) {
    throw new PdfRenderError(
      `That PDF has ${document.numPages} pages; up to ${MAX_PDF_PAGES} can be annotated at once.`,
    )
  }

  const pages: RenderedPdfPage[] = []
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber)
    const unscaled = page.getViewport({ scale: 1 })
    const scale = Math.min(2, MAX_RENDER_WIDTH / unscaled.width)
    const viewport = page.getViewport({ scale })

    const canvas = window.document.createElement('canvas')
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    const context = canvas.getContext('2d')
    if (!context) throw new PdfRenderError('This browser could not render the PDF.')

    // A transparent background would leave black-on-transparent text invisible
    // against the canvas.
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)

    await page.render({ canvas, canvasContext: context, viewport } as never).promise

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new PdfRenderError('This browser could not export the rendered page.')

    pages.push({ pageNumber, blob, width: canvas.width, height: canvas.height })
    options.onProgress?.(pageNumber, document.numPages)

    // Release the bitmap before the next page; a 30-page document otherwise
    // holds every canvas alive at once.
    canvas.width = 0
    canvas.height = 0
  }

  return pages
}
