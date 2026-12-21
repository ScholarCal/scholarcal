/**
 * Client-side save discipline for a note's drawing.
 *
 * Excalidraw calls `onChange` for everything — pointer moves, selection, scroll,
 * zoom — and the surface used to turn each of those into a debounced PUT of the
 * full scene. Two notes produced ~9.5k writes in a week, at peaks of 40 a
 * minute, with overlapping requests carrying the same `expected_version` and
 * writes continuing after a 409. This module is the fix (PERF-010):
 *
 * - **Content equality.** `sceneFingerprint` reduces a scene to what is actually
 *   persisted and meaningful: each element's identity and edit counters, the
 *   persisted editor settings (not scroll/zoom/selection), and the file ids. A
 *   scene whose fingerprint matches the last saved one is not written.
 * - **Single flight.** At most one write is in flight. Edits that arrive meanwhile
 *   replace one another; only the newest is sent, after the previous write has
 *   returned the version to send it against.
 * - **Conflict latch.** A 409 stops all writes until the person chooses — reload
 *   the latest stored drawing (`reset`) or overwrite it with theirs
 *   (`overwrite`). Nothing is retried or merged automatically: a drawing cannot
 *   be reconstructed from two partial versions.
 */

import type { DrawingScene } from './drawing'
import { PERSISTED_APP_STATE } from './drawing'

/** Persisted, but viewport rather than content: moving around is not an edit. */
const VIEWPORT_APP_STATE = new Set(['scrollX', 'scrollY', 'zoom'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function elementKey(element: unknown): string {
  if (isRecord(element) && typeof element.id === 'string' && typeof element.version === 'number') {
    // Excalidraw bumps `version` (and re-rolls `versionNonce`) on every change to
    // an element, deletion included, so this pair identifies its content.
    return `${element.id}:${element.version}:${String(element.versionNonce ?? '')}:${element.isDeleted ? 1 : 0}`
  }
  // Something without edit counters (an older or foreign element): compare it whole.
  return `~${JSON.stringify(element)}`
}

/**
 * A string that changes exactly when the stored drawing would.
 *
 * Inlined image bytes are ignored (they are stripped before storage); file
 * identity is what matters.
 */
export function sceneFingerprint(scene: DrawingScene): string {
  const elements = (Array.isArray(scene.elements) ? scene.elements : []).map(elementKey).join('|')

  const appState = isRecord(scene.appState) ? scene.appState : {}
  const settings = Object.keys(appState)
    .filter((key) => PERSISTED_APP_STATE.has(key) && !VIEWPORT_APP_STATE.has(key))
    .sort()
    .map((key) => `${key}=${JSON.stringify(appState[key])}`)
    .join(',')

  const files = isRecord(scene.files) ? Object.keys(scene.files).sort().join(',') : ''

  return `${elements}#${settings}#${files}`
}

export type DrawingSaveResult =
  | { kind: 'ok'; version: number }
  | { kind: 'conflict' }
  | { kind: 'error'; message: string }

export type DrawingSaveState = 'idle' | 'saving' | 'saved' | 'conflict' | 'error'

export type DrawingSaveTransport = (
  scene: DrawingScene,
  expectedVersion: number,
  extras: Record<string, unknown>,
) => Promise<DrawingSaveResult>

export type DrawingSaveControllerOptions = {
  send: DrawingSaveTransport
  debounceMs: number
  initialVersion: number
  initialScene: DrawingScene
  onStateChange?: (state: DrawingSaveState) => void
}

export class DrawingSaveController {
  private readonly send: DrawingSaveTransport
  private readonly debounceMs: number
  private readonly onStateChange: (state: DrawingSaveState) => void

  private currentVersion: number
  private savedFingerprint: string
  private pending: DrawingScene | null = null
  /** Non-null forces the next write even if the content looks unchanged. */
  private pendingExtras: Record<string, unknown> | null = null
  private inflight: Promise<DrawingSaveResult> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private conflicted = false
  /** Bumped by `reset`, so a write that started before it cannot touch the new state. */
  private generation = 0

  constructor(options: DrawingSaveControllerOptions) {
    this.send = options.send
    this.debounceMs = options.debounceMs
    this.onStateChange = options.onStateChange ?? (() => {})
    this.currentVersion = options.initialVersion
    this.savedFingerprint = sceneFingerprint(options.initialScene)
  }

  get version(): number { return this.currentVersion }
  get isConflicted(): boolean { return this.conflicted }
  get hasPendingChanges(): boolean { return this.pending !== null }

  /** Record the editor's latest scene; written after a quiet period. */
  queue(scene: DrawingScene): void {
    this.pending = scene
    // During a conflict the newest scene is kept for a possible overwrite, but
    // nothing is scheduled. While a write is in flight its completion schedules.
    if (this.conflicted || this.inflight) return
    this.schedule()
  }

  /**
   * Write whatever is pending now and resolve once nothing is left to write
   * (or writing is blocked by a conflict or an error). Used on unmount and when
   * the tab is hidden, so the last stroke is not lost.
   */
  async flush(): Promise<void> {
    this.clearTimer()
    for (;;) {
      if (this.inflight) {
        await this.inflight
        this.clearTimer()
        continue
      }
      const next = this.sendPending()
      if (!next) return
      const result = await next
      this.clearTimer()
      if (result.kind !== 'ok') return
    }
  }

  /** Write this scene immediately, with metadata, regardless of content equality. */
  async saveNow(scene: DrawingScene, extras: Record<string, unknown> = {}): Promise<DrawingSaveResult> {
    this.pending = scene
    this.pendingExtras = { ...(this.pendingExtras ?? {}), ...extras }
    this.clearTimer()
    while (this.inflight) await this.inflight
    this.clearTimer()
    if (this.conflicted) return { kind: 'conflict' }
    const next = this.sendPending()
    return next ? next : { kind: 'ok', version: this.currentVersion }
  }

  /**
   * Resolve a conflict by replacing the stored drawing with the local one.
   * `serverVersion` is the version currently stored, read just before this.
   */
  async overwrite(serverVersion: number): Promise<void> {
    this.conflicted = false
    this.currentVersion = serverVersion
    if (this.pending) this.pendingExtras = this.pendingExtras ?? {}
    await this.flush()
  }

  /** Resolve a conflict (or start over) from the stored drawing, dropping local edits. */
  reset(version: number, scene: DrawingScene): void {
    this.generation += 1
    this.clearTimer()
    this.pending = null
    this.pendingExtras = null
    this.conflicted = false
    this.inflight = null
    this.currentVersion = version
    this.savedFingerprint = sceneFingerprint(scene)
    this.onStateChange('idle')
  }

  private schedule(): void {
    this.clearTimer()
    this.timer = setTimeout(() => {
      this.timer = null
      void this.sendPending()
    }, this.debounceMs)
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private sendPending(): Promise<DrawingSaveResult> | null {
    if (this.conflicted || this.inflight || !this.pending) return null

    const scene = this.pending
    const extras = this.pendingExtras
    const fingerprint = sceneFingerprint(scene)
    this.pending = null
    this.pendingExtras = null
    if (!extras && fingerprint === this.savedFingerprint) return null

    const generation = this.generation
    this.onStateChange('saving')

    const write = this.send(scene, this.currentVersion, extras ?? {})
      .catch((error): DrawingSaveResult => ({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Could not save the drawing',
      }))
      .then((result) => {
        if (generation !== this.generation) return result
        this.inflight = null
        this.settle(result, scene, extras, fingerprint)
        return result
      })
    this.inflight = write
    return write
  }

  private settle(
    result: DrawingSaveResult,
    scene: DrawingScene,
    extras: Record<string, unknown> | null,
    fingerprint: string,
  ): void {
    if (result.kind === 'ok') {
      this.currentVersion = result.version
      this.savedFingerprint = fingerprint
      this.onStateChange('saved')
      if (this.pending) this.schedule()
      return
    }

    // Keep what failed to write unless something newer already supersedes it,
    // and keep its metadata either way.
    if (!this.pending) this.pending = scene
    if (extras) this.pendingExtras = { ...extras, ...(this.pendingExtras ?? {}) }

    if (result.kind === 'conflict') {
      this.conflicted = true
      this.clearTimer()
      this.onStateChange('conflict')
      return
    }
    // No automatic retry: a failing endpoint must not turn into a write loop.
    // The next edit or flush tries again.
    this.onStateChange('error')
  }
}
