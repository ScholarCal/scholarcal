'use client'

/**
 * The drawing surface for a note: freehand sketching, and annotating a PDF.
 *
 * Excalidraw is loaded dynamically with `ssr: false`. It touches `window` at
 * module scope, so importing it normally breaks the App Router build outright —
 * and it is large enough that a note which never opens this tab should not pay
 * for it.
 *
 * The scene lives in its own table rather than inside the note document; see
 * `lib/notes/drawing.ts` for why. Saving goes through `DrawingSaveController`
 * (`lib/notes/drawingSync.ts`): debounced, skipped when nothing persisted
 * changed, one write in flight at a time, and version-guarded. A drawing is easy
 * to lose and impossible to reconstruct, so a conflicting save stops all writes
 * until the person reloads the latest version or chooses to keep theirs.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { FileUp, Loader2, TriangleAlert } from 'lucide-react'
import { useTheme } from 'next-themes'

// Excalidraw ships its own stylesheet; without it the canvas renders unstyled.
// Imported here rather than globally so a note that never opens this tab does
// not download it.
import '@excalidraw/excalidraw/index.css'

import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import {
  DrawingValidationError,
  EMPTY_SCENE,
  pdfPagesToElements,
  sanitizeScene,
  type DrawingScene,
} from '@/lib/notes/drawing'
import {
  DrawingSaveController,
  type DrawingSaveResult,
  type DrawingSaveState,
} from '@/lib/notes/drawingSync'
import { MAX_PDF_PAGES, PdfRenderError, renderPdfToImages } from '@/lib/notes/pdfPages'

const Excalidraw = dynamic(
  async () => (await import('@excalidraw/excalidraw')).Excalidraw,
  {
    ssr: false,
    loading: () => (
      <div className="grid h-full place-items-center text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading the canvas…
        </span>
      </div>
    ),
  },
)

const SAVE_DEBOUNCE_MS = 1200
/** Browsers cap keepalive request bodies at 64 KB; larger saves go as normal requests. */
const KEEPALIVE_MAX_BYTES = 60_000

type StoredDrawing = {
  scene: DrawingScene
  source_pdf_name: string | null
  page_count: number
  version: number
}

async function fetchStoredDrawing(noteId: string): Promise<StoredDrawing> {
  const response = await fetch(`/api/notes/${noteId}/drawing`, { credentials: 'include', cache: 'no-store' })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? 'Could not load the drawing')
  return body.drawing as StoredDrawing
}

/** The PUT, reduced to the three outcomes the save controller acts on. */
function drawingTransport(noteId: string) {
  return async (scene: DrawingScene, expectedVersion: number, extras: Record<string, unknown>): Promise<DrawingSaveResult> => {
    let payload: string
    try {
      // Strip what the server would strip anyway (inlined image bytes, transient
      // UI state) so it is never uploaded in the first place.
      payload = JSON.stringify({ scene: sanitizeScene(scene), expected_version: expectedVersion, ...extras })
    } catch (error) {
      const message = error instanceof DrawingValidationError ? error.message : 'Could not prepare the drawing'
      toast({ title: 'Drawing not saved', description: message, variant: 'destructive' })
      return { kind: 'error', message }
    }

    try {
      const response = await fetch(`/api/notes/${noteId}/drawing`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: payload,
        // Lets the last save survive the tab closing, when it is small enough.
        keepalive: payload.length < KEEPALIVE_MAX_BYTES,
      })
      const body = await response.json().catch(() => ({}))
      // Refusing beats merging: a drawing cannot be reconstructed from two
      // partial versions, so the person decides rather than one being lost.
      if (response.status === 409) return { kind: 'conflict' }
      if (!response.ok) throw new Error(body.error ?? 'Could not save the drawing')
      return { kind: 'ok', version: Number(body.drawing?.version ?? expectedVersion + 1) }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      toast({ title: 'Drawing not saved', description: message, variant: 'destructive' })
      return { kind: 'error', message }
    }
  }
}

export function DrawingCanvas({ noteId }: { noteId: string }) {
  const { resolvedTheme } = useTheme()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [initial, setInitial] = useState<StoredDrawing | null>(null)
  const [saveState, setSaveState] = useState<DrawingSaveState>('idle')
  const [importing, setImporting] = useState<string | null>(null)
  const [resolving, setResolving] = useState(false)
  // Bumped to remount the editor onto a freshly loaded scene after "Reload latest".
  const [canvasKey, setCanvasKey] = useState(0)

  const controllerRef = useRef<DrawingSaveController | null>(null)
  const apiRef = useRef<{ updateScene: (scene: unknown) => void; addFiles: (files: unknown[]) => void } | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  // Set while this component is applying a scene itself, so the resulting
  // onChange does not immediately queue a save of what was just loaded.
  const applyingRef = useRef(false)

  useEffect(() => {
    let disposed = false
    void (async () => {
      try {
        const drawing = await fetchStoredDrawing(noteId)
        if (disposed) return
        controllerRef.current = new DrawingSaveController({
          send: drawingTransport(noteId),
          debounceMs: SAVE_DEBOUNCE_MS,
          initialVersion: drawing.version ?? 0,
          initialScene: drawing.scene ?? EMPTY_SCENE,
          onStateChange: setSaveState,
        })
        setInitial(drawing)
      } catch (error) {
        if (!disposed) setLoadError(error instanceof Error ? error.message : 'Could not load the drawing')
      } finally {
        if (!disposed) setLoading(false)
      }
    })()
    return () => {
      disposed = true
      // Leaving the note (or the Draw tab) must not lose the last stroke.
      void controllerRef.current?.flush()
      controllerRef.current = null
    }
  }, [noteId])

  // Hidden tabs may be frozen or discarded; write what is pending first.
  useEffect(() => {
    const flushIfHidden = () => {
      if (document.visibilityState === 'hidden') void controllerRef.current?.flush()
    }
    const flush = () => { void controllerRef.current?.flush() }
    document.addEventListener('visibilitychange', flushIfHidden)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', flushIfHidden)
      window.removeEventListener('pagehide', flush)
    }
  }, [])

  const handleChange = useCallback((elements: readonly unknown[], appState: Record<string, unknown>, files: unknown) => {
    if (applyingRef.current) return
    // Cheap by design: this runs on every pointer move. Equality is checked
    // once per quiet period inside the controller, not here.
    controllerRef.current?.queue({
      elements: [...elements],
      appState: appState as DrawingScene['appState'],
      files: (files ?? undefined) as DrawingScene['files'],
    })
  }, [])

  const reloadLatest = useCallback(async () => {
    setResolving(true)
    try {
      const drawing = await fetchStoredDrawing(noteId)
      controllerRef.current?.reset(drawing.version ?? 0, drawing.scene ?? EMPTY_SCENE)
      setInitial(drawing)
      setCanvasKey((key) => key + 1)
    } catch (error) {
      toast({
        title: 'Could not reload the drawing',
        description: error instanceof Error ? error.message : 'Unknown error',
        variant: 'destructive',
      })
    } finally {
      setResolving(false)
    }
  }, [noteId])

  const overwriteWithMine = useCallback(async () => {
    if (!window.confirm('Replace the version saved elsewhere with the drawing on this screen? The other version will be lost.')) return
    setResolving(true)
    try {
      // Overwrite against what is stored now, not what this tab last saw.
      const drawing = await fetchStoredDrawing(noteId)
      await controllerRef.current?.overwrite(drawing.version ?? 0)
    } catch (error) {
      toast({
        title: 'Could not overwrite the drawing',
        description: error instanceof Error ? error.message : 'Unknown error',
        variant: 'destructive',
      })
    } finally {
      setResolving(false)
    }
  }, [noteId])

  const importPdf = useCallback(async (file: File) => {
    setImporting('Reading the PDF…')
    try {
      const pages = await renderPdfToImages(file, {
        onProgress: (done, total) => setImporting(`Rendering page ${done} of ${total}…`),
      })

      setImporting('Uploading pages…')
      const formData = new FormData()
      pages.forEach((page) => {
        formData.append('files', new File([page.blob], `page-${page.pageNumber}.png`, { type: 'image/png' }))
      })

      const response = await fetch(`/api/notes/${noteId}/drawing/assets`, {
        method: 'POST',
        credentials: 'include',
        body: formData,
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Could not upload the rendered pages')

      const assets = body.assets as Array<{ url: string }>
      const { elements, files } = pdfPagesToElements(
        pages.map((page, index) => ({
          url: assets[index]?.url ?? '',
          width: page.width,
          height: page.height,
        })),
      )

      applyingRef.current = true
      apiRef.current?.addFiles(Object.values(files))
      apiRef.current?.updateScene({ elements })
      applyingRef.current = false

      const result = await controllerRef.current?.saveNow(
        { elements, appState: {}, files },
        { source_pdf_name: file.name, page_count: pages.length },
      )
      if (result?.kind !== 'ok') return
      toast({
        title: 'PDF ready to annotate',
        description: `${pages.length} page${pages.length === 1 ? '' : 's'} placed. Draw on top — the original is untouched.`,
      })
    } catch (error) {
      toast({
        title: 'Could not import that PDF',
        description: error instanceof PdfRenderError
          ? error.message
          : error instanceof Error ? error.message : 'Unknown error',
        variant: 'destructive',
      })
    } finally {
      setImporting(null)
    }
  }, [noteId])

  const initialData = useMemo(() => {
    if (!initial) return undefined
    const scene = initial.scene ?? EMPTY_SCENE
    return {
      elements: scene.elements as never,
      appState: { ...scene.appState, collaborators: new Map() } as never,
      files: (scene.files ?? {}) as never,
      scrollToContent: true,
    }
  }, [initial])

  if (loading) {
    return (
      <div className="grid h-full place-items-center text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" /> Opening the canvas…
        </span>
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div className="space-y-2">
          <TriangleAlert className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="text-sm font-medium">{loadError}</p>
          <p className="text-xs text-muted-foreground">Nothing was lost — reload to try again.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={Boolean(importing)}
          onClick={() => fileInputRef.current?.click()}
        >
          {importing ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileUp className="mr-1.5 h-4 w-4" />}
          {importing ?? 'Annotate a PDF'}
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void importPdf(file)
          }}
        />

        {initial?.source_pdf_name ? (
          <span className="truncate text-xs text-muted-foreground">
            {initial.source_pdf_name} · {initial.page_count} page{initial.page_count === 1 ? '' : 's'}
          </span>
        ) : (
          <span className="hidden text-xs text-muted-foreground sm:inline">
            Up to {MAX_PDF_PAGES} pages. Pages are locked so your annotations stay put.
          </span>
        )}

        <span className="ml-auto text-xs text-muted-foreground" role="status">
          {saveState === 'saving' && 'Saving…'}
          {saveState === 'saved' && 'Saved'}
          {saveState === 'error' && 'Not saved'}
          {saveState === 'conflict' && 'Changed elsewhere — not saving until you choose'}
        </span>
        {saveState === 'conflict' && (
          <>
            <Button type="button" size="sm" variant="outline" disabled={resolving} onClick={() => void reloadLatest()}>
              Reload latest
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={resolving} onClick={() => void overwriteWithMine()}>
              Keep mine
            </Button>
          </>
        )}
      </div>

      <div className="min-h-0 flex-1">
        <Excalidraw
          key={canvasKey}
          initialData={initialData}
          excalidrawAPI={(api: unknown) => {
            apiRef.current = api as typeof apiRef.current
          }}
          onChange={handleChange as never}
          theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
          UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false } }}
        />
      </div>
    </div>
  )
}
