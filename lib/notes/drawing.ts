/**
 * The drawing attached to a note, and what may be stored in one.
 *
 * Excalidraw scenes are big, loosely-typed, and written by a third-party editor
 * that changes shape between versions, so they are stored as opaque JSON rather
 * than modelled field by field. That makes validation a size-and-shape question
 * instead of a schema question: reject what could hurt us, keep what we do not
 * understand, and never let the editor's own churn become a save failure.
 *
 * What is checked:
 *
 * - **Shape.** `elements` must be an array and `appState` an object, because
 *   the editor crashes on anything else and a stored crash is not recoverable
 *   through the UI that stored it.
 * - **Size.** A scene is a drawing, not a document store. The database enforces
 *   5 MB; this rejects earlier with a message a person can act on.
 * - **Embedded binaries.** Excalidraw will inline images as base64 `dataURL`s
 *   in `files`, which is how a scene silently becomes tens of megabytes. Those
 *   belong in blob storage, so they are stripped here and the element keeps its
 *   `fileId` reference.
 *
 * `collaborators` is dropped: it is live-session state that serialises as a Map
 * and has no meaning once saved.
 */

/** Matches the CHECK in 20260902180000_create_note_drawings.sql, minus overhead. */
export const MAX_SCENE_BYTES = 4 * 1024 * 1024
export const MAX_SCENE_ELEMENTS = 20_000

export type DrawingScene = {
  elements: unknown[]
  appState: Record<string, unknown>
  /** Blob-backed assets, keyed by Excalidraw's fileId. */
  files?: Record<string, unknown>
}

export const EMPTY_SCENE: DrawingScene = { elements: [], appState: {} }

export class DrawingValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DrawingValidationError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/**
 * `appState` keys worth keeping.
 *
 * Excalidraw puts a great deal of transient interaction state in here — what is
 * selected, what is being dragged, the cursor. Persisting it means reopening a
 * note into whatever the last editor was mid-gesture, so only the settings a
 * person would expect to survive are kept.
 */
export const PERSISTED_APP_STATE: ReadonlySet<string> = new Set([
  'viewBackgroundColor',
  'currentItemStrokeColor',
  'currentItemBackgroundColor',
  'currentItemFillStyle',
  'currentItemStrokeWidth',
  'currentItemStrokeStyle',
  'currentItemRoughness',
  'currentItemOpacity',
  'currentItemFontFamily',
  'currentItemFontSize',
  'currentItemTextAlign',
  'currentItemRoundness',
  'gridSize',
  'scrollX',
  'scrollY',
  'zoom',
])

/**
 * A scene safe to store.
 *
 * Throws `DrawingValidationError` for anything a caller should be told about;
 * quietly drops what it merely has no use for.
 */
export function sanitizeScene(value: unknown): DrawingScene {
  if (!isRecord(value)) throw new DrawingValidationError('A drawing must be an object')

  const elements = value.elements
  if (!Array.isArray(elements)) throw new DrawingValidationError('A drawing must have an elements array')
  if (elements.length > MAX_SCENE_ELEMENTS) {
    throw new DrawingValidationError(`A drawing may hold at most ${MAX_SCENE_ELEMENTS} elements`)
  }

  const rawAppState = isRecord(value.appState) ? value.appState : {}
  const appState: Record<string, unknown> = {}
  for (const key of Object.keys(rawAppState)) {
    if (PERSISTED_APP_STATE.has(key)) appState[key] = rawAppState[key]
  }

  const scene: DrawingScene = { elements, appState }

  // Files are kept as references only. An inlined base64 image is how a scene
  // silently becomes tens of megabytes; the bytes belong in blob storage, and
  // the element's fileId still points at them.
  if (isRecord(value.files)) {
    const files: Record<string, unknown> = {}
    for (const [fileId, file] of Object.entries(value.files)) {
      if (!isRecord(file)) continue
      const { dataURL, ...rest } = file
      files[fileId] = typeof dataURL === 'string' && dataURL.startsWith('http')
        ? { ...rest, dataURL }
        : rest
    }
    if (Object.keys(files).length > 0) scene.files = files
  }

  const size = JSON.stringify(scene).length
  if (size > MAX_SCENE_BYTES) {
    throw new DrawingValidationError(
      `This drawing is ${Math.round(size / 1024 / 1024)} MB, over the ${MAX_SCENE_BYTES / 1024 / 1024} MB limit`,
    )
  }

  return scene
}

/** True when a scene holds nothing a person drew. */
export function isEmptyScene(scene: DrawingScene): boolean {
  return scene.elements.length === 0
}

export type PdfPageImage = {
  /** Blob URL of the rendered page. */
  url: string
  width: number
  height: number
}

/** Space between stacked pages, in scene units. */
const PAGE_GAP = 40

/**
 * PDF pages as locked Excalidraw image elements, stacked down the canvas.
 *
 * Locked on purpose: the pages are a backdrop to annotate, not shapes to
 * rearrange, and a worksheet that can be dragged out from under its own
 * annotations is worse than one that cannot be moved at all. The PDF is never
 * rewritten — annotations are ordinary elements drawn on top — so the original
 * document stays intact and the backdrop can be re-rendered from
 * `source_pdf_url`.
 */
export function pdfPagesToElements(pages: readonly PdfPageImage[]): {
  elements: Record<string, unknown>[]
  files: Record<string, unknown>
} {
  const elements: Record<string, unknown>[] = []
  const files: Record<string, unknown> = {}
  let offsetY = 0

  pages.forEach((page, index) => {
    const fileId = `pdf-page-${index + 1}`
    files[fileId] = {
      id: fileId,
      mimeType: 'image/png',
      dataURL: page.url,
      created: Date.now(),
    }
    elements.push({
      id: `pdf-page-element-${index + 1}`,
      type: 'image',
      fileId,
      x: 0,
      y: offsetY,
      width: page.width,
      height: page.height,
      angle: 0,
      strokeColor: 'transparent',
      backgroundColor: 'transparent',
      fillStyle: 'solid',
      strokeWidth: 1,
      strokeStyle: 'solid',
      roughness: 0,
      opacity: 100,
      groupIds: [],
      frameId: null,
      roundness: null,
      seed: index + 1,
      version: 1,
      versionNonce: index + 1,
      isDeleted: false,
      boundElements: null,
      updated: Date.now(),
      link: null,
      locked: true,
      status: 'saved',
      scale: [1, 1],
    })
    offsetY += page.height + PAGE_GAP
  })

  return { elements, files }
}
