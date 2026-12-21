'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import type { EditableNote, NoteRecord, NoteResponse } from '../components/notes/noteTypes'

export const NOTE_LOCAL_DRAFT_DELAY_MS = 350
export const NOTE_AUTOSAVE_DELAY_MS = 800

export type NoteAutosaveStatus =
  | 'idle'
  | 'editing'
  | 'saving'
  | 'saved'
  | 'offline'
  | 'conflict'
  | 'error'

export type StoredNoteDraft = {
  noteId: string
  baseVersion: number
  value: EditableNote
  savedAt: string
  pendingMutation?: PendingNoteMutation
}

export type PendingNoteMutation = {
  id: string
  expectedVersion: number
  value: EditableNote
}

type UseNoteAutosaveOptions = {
  noteId: string
  userScope: string
  initialVersion: number
  initialValue: EditableNote
  value: EditableNote
  enabled?: boolean
  initialConflictNote?: NoteRecord | null
  acknowledgedMutationId?: string | null
  onSaved?: (note: NoteRecord) => void
}

function valueSignature(value: EditableNote): string {
  // Markdown is a derived export format and is not sent to the canonical API.
  // Excluding it prevents serializer-only differences from causing a save.
  return JSON.stringify({
    title: value.title,
    content_json: value.content_json,
    course_name: value.course_name,
    tags: value.tags,
    is_pinned: value.is_pinned,
  })
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function createNoteMutationId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  const bytes = new Uint8Array(16)
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256)
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function noteMutationForSave(
  pending: PendingNoteMutation | null,
  expectedVersion: number,
  value: EditableNote,
): PendingNoteMutation {
  return pending ?? { id: createNoteMutationId(), expectedVersion, value }
}

/**
 * A fetched conflict copy may replace the editor only when the user has not
 * changed their local draft while that request was in flight.
 */
export function canApplyConflictReload(startRevision: number, currentRevision: number): boolean {
  return startRevision === currentRevision
}

export function shouldReviewLocalNoteDraft(
  serverVersion: number,
  acknowledgedMutationId: string | null | undefined,
  draft: StoredNoteDraft | null,
): boolean {
  if (!draft || draft.baseVersion === serverVersion) return false
  return !draft.pendingMutation || draft.pendingMutation.id !== acknowledgedMutationId
}

export function noteDraftStorageKey(userScope: string, noteId: string): string {
  return `scholarcal.note-draft.v1.${encodeURIComponent(userScope)}.${encodeURIComponent(noteId)}`
}

export function readLocalNoteDraft(userScope: string, noteId: string): StoredNoteDraft | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(noteDraftStorageKey(userScope, noteId))
    if (!raw) return null
    const draft = JSON.parse(raw) as Partial<StoredNoteDraft>
    if (
      draft.noteId !== noteId
      || !Number.isInteger(draft.baseVersion)
      || !draft.value
      || typeof draft.value !== 'object'
      || typeof draft.savedAt !== 'string'
    ) {
      return null
    }
    if (draft.pendingMutation !== undefined) {
      const pending = draft.pendingMutation as Partial<PendingNoteMutation>
      if (
        !pending
        || typeof pending !== 'object'
        || typeof pending.id !== 'string'
        || !UUID_PATTERN.test(pending.id)
        || !Number.isInteger(pending.expectedVersion)
        || Number(pending.expectedVersion) < 1
        || !pending.value
        || typeof pending.value !== 'object'
      ) {
        return null
      }
    }
    return draft as StoredNoteDraft
  } catch {
    return null
  }
}

export function writeLocalNoteDraft(
  userScope: string,
  noteId: string,
  baseVersion: number,
  value: EditableNote,
  pendingMutation?: PendingNoteMutation | null,
): void {
  if (typeof window === 'undefined') return
  try {
    const draft: StoredNoteDraft = {
      noteId,
      baseVersion,
      value,
      savedAt: new Date().toISOString(),
      ...(pendingMutation ? { pendingMutation } : {}),
    }
    window.localStorage.setItem(noteDraftStorageKey(userScope, noteId), JSON.stringify(draft))
  } catch {
    // A server save can still succeed if private browsing or storage quotas
    // prevent the extra crash-recovery copy.
  }
}

export function removeLocalNoteDraft(userScope: string, noteId: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(noteDraftStorageKey(userScope, noteId))
  } catch {
    // Ignore unavailable browser storage.
  }
}

async function responseBody(response: Response): Promise<NoteResponse> {
  return response.json().catch(() => ({})) as Promise<NoteResponse>
}

class NoteAutosaveHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'NoteAutosaveHttpError'
  }
}

export function isRetryableNoteSaveStatus(status: number | undefined): boolean {
  return status === undefined || status === 429 || status >= 500
}

export function useNoteAutosave({
  noteId,
  userScope,
  initialVersion,
  initialValue,
  value,
  enabled = true,
  initialConflictNote = null,
  acknowledgedMutationId = null,
  onSaved,
}: UseNoteAutosaveOptions) {
  const initialConflictStatus = initialConflictNote ? 'conflict' : 'idle'
  const [status, setStatus] = useState<NoteAutosaveStatus>(initialConflictStatus)
  const [error, setError] = useState<string | null>(initialConflictNote
    ? 'This offline draft started from an older version. Review it before replacing the newer copy.'
    : null)
  const [conflictNote, setConflictNote] = useState<NoteRecord | null>(initialConflictNote)
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null)
  const [initialStoredDraft] = useState(() => readLocalNoteDraft(userScope, noteId))
  const valueRef = useRef(value)
  const versionRef = useRef(initialVersion)
  const savedSignatureRef = useRef(valueSignature(initialValue))
  const localDraftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const serverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeSaveRef = useRef<Promise<NoteRecord | null> | null>(null)
  const pendingMutationRef = useRef<PendingNoteMutation | null>(
    initialStoredDraft?.pendingMutation?.id === acknowledgedMutationId
      ? null
      : initialStoredDraft?.pendingMutation ?? null,
  )
  const performSaveRef = useRef<(expectedVersion?: number) => Promise<NoteRecord | null>>(async () => null)
  const mountedRef = useRef(true)
  const onSavedRef = useRef(onSaved)
  const statusRef = useRef<NoteAutosaveStatus>(initialConflictStatus)

  onSavedRef.current = onSaved
  valueRef.current = value

  const setAutosaveStatus = useCallback((nextStatus: NoteAutosaveStatus) => {
    statusRef.current = nextStatus
    if (mountedRef.current) setStatus(nextStatus)
  }, [])

  const clearLocalDraftTimer = useCallback(() => {
    if (localDraftTimerRef.current) clearTimeout(localDraftTimerRef.current)
    localDraftTimerRef.current = null
  }, [])

  const clearServerTimer = useCallback(() => {
    if (serverTimerRef.current) clearTimeout(serverTimerRef.current)
    serverTimerRef.current = null
  }, [])

  const persistLocalDraft = useCallback(() => {
    writeLocalNoteDraft(
      userScope,
      noteId,
      versionRef.current,
      valueRef.current,
      pendingMutationRef.current,
    )
  }, [noteId, userScope])

  const fetchLatest = useCallback(async (): Promise<NoteRecord | null> => {
    const response = await fetch(`/api/notes/${encodeURIComponent(noteId)}`, {
      credentials: 'include',
    })
    const body = await responseBody(response)
    if (!response.ok || !body.note) return null
    return body.note
  }, [noteId])

  const performSave = useCallback(async (expectedVersion?: number): Promise<NoteRecord | null> => {
    if (!enabled) return null
    clearServerTimer()

    while (activeSaveRef.current) {
      await activeSaveRef.current
    }
    if (
      !pendingMutationRef.current
      && valueSignature(valueRef.current) === savedSignatureRef.current
    ) return null

    const savePromise = (async () => {
      let savedResult: NoteRecord | null = null
      let nextExpectedVersion = expectedVersion

      // Usually one pass is enough. A second pass drains edits made while an
      // uncertain, persisted mutation was being retried.
      for (let pass = 0; pass < 2; pass += 1) {
        let mutation = pendingMutationRef.current
        if (!mutation) {
          const nextValue = valueRef.current
          if (valueSignature(nextValue) === savedSignatureRef.current) return savedResult
          mutation = noteMutationForSave(
            pendingMutationRef.current,
            nextExpectedVersion ?? versionRef.current,
            nextValue,
          )
          pendingMutationRef.current = mutation
          persistLocalDraft()
        }
        const sentSignature = valueSignature(mutation.value)

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          persistLocalDraft()
          setAutosaveStatus('offline')
          return savedResult
        }

        if (mountedRef.current) {
          setAutosaveStatus('saving')
          setError(null)
        }

        try {
          const response = await fetch(`/api/notes/${encodeURIComponent(noteId)}`, {
            method: 'PATCH',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              expected_version: mutation.expectedVersion,
              client_mutation_id: mutation.id,
              title: mutation.value.title,
              content_json: mutation.value.content_json,
              course_name: mutation.value.course_name,
              tags: mutation.value.tags,
              is_pinned: mutation.value.is_pinned,
            }),
          })
          const body = await responseBody(response)

          if (response.status === 409) {
            const latest = body.current_note ?? body.note ?? await fetchLatest()
            // Keep the rejected mutation until the user explicitly chooses
            // which side wins; that snapshot is part of the conflict record.
            persistLocalDraft()
            if (mountedRef.current) {
              setConflictNote(latest)
              setError(body.error ?? 'This note changed on another device.')
              setAutosaveStatus('conflict')
            }
            return savedResult
          }

          if (!response.ok || !body.note) {
            throw new NoteAutosaveHttpError(body.error ?? `Could not save note (${response.status}).`, response.status)
          }

          const savedNote = body.note
          versionRef.current = savedNote.version
          savedSignatureRef.current = sentSignature
          pendingMutationRef.current = null
          nextExpectedVersion = undefined
          savedResult = savedNote
          onSavedRef.current?.(savedNote)

          if (valueSignature(valueRef.current) === sentSignature) {
            removeLocalNoteDraft(userScope, noteId)
            if (mountedRef.current) {
              setAutosaveStatus('saved')
              setLastSavedAt(savedNote.updated_at || new Date().toISOString())
              setConflictNote(null)
            }
            return savedNote
          }

          // Preserve edits made during the request against the newly
          // acknowledged base, then use the second pass to save them.
          persistLocalDraft()
          if (mountedRef.current) {
            setAutosaveStatus('editing')
          }
        } catch (cause) {
          // The server may have committed even if the response was lost. Keep
          // this exact id/value/version tuple for ambiguous failures. A
          // definitive client error cannot have committed, so release the bad
          // snapshot and let corrected input create a fresh mutation.
          const retryable = isRetryableNoteSaveStatus(cause instanceof NoteAutosaveHttpError ? cause.status : undefined)
          if (!retryable) pendingMutationRef.current = null
          persistLocalDraft()
          const offline = typeof navigator !== 'undefined' && !navigator.onLine
          if (mountedRef.current) {
            setAutosaveStatus(offline ? 'offline' : 'error')
            setError(cause instanceof Error ? cause.message : 'Could not save this note.')
          }
          return savedResult
        }
      }

      if (valueSignature(valueRef.current) !== savedSignatureRef.current) {
        clearServerTimer()
        serverTimerRef.current = setTimeout(
          () => void performSaveRef.current(),
          NOTE_AUTOSAVE_DELAY_MS,
        )
      }
      return savedResult
    })()

    activeSaveRef.current = savePromise
    try {
      return await savePromise
    } finally {
      if (activeSaveRef.current === savePromise) activeSaveRef.current = null
    }
  }, [clearServerTimer, enabled, fetchLatest, noteId, persistLocalDraft, setAutosaveStatus, userScope])

  performSaveRef.current = performSave

  useEffect(() => {
    if (initialVersion > versionRef.current) versionRef.current = initialVersion
  }, [initialVersion])

  useEffect(() => {
    if (!enabled) return
    const signature = valueSignature(value)
    if (signature === savedSignatureRef.current && !pendingMutationRef.current) {
      removeLocalNoteDraft(userScope, noteId)
      return
    }

    clearLocalDraftTimer()
    localDraftTimerRef.current = setTimeout(persistLocalDraft, NOTE_LOCAL_DRAFT_DELAY_MS)

    if (statusRef.current !== 'conflict') {
      setAutosaveStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'editing')
      setError(null)
      clearServerTimer()
      if (typeof navigator === 'undefined' || navigator.onLine) {
        serverTimerRef.current = setTimeout(() => {
          void performSave()
        }, NOTE_AUTOSAVE_DELAY_MS)
      }
    }

    return () => {
      clearLocalDraftTimer()
      clearServerTimer()
    }
  }, [clearLocalDraftTimer, clearServerTimer, enabled, noteId, performSave, persistLocalDraft, setAutosaveStatus, userScope, value])

  useEffect(() => {
    const handleOnline = () => {
      if (
        (!pendingMutationRef.current && valueSignature(valueRef.current) === savedSignatureRef.current)
        || conflictNote
      ) return
      setAutosaveStatus('editing')
      clearServerTimer()
      serverTimerRef.current = setTimeout(() => void performSave(), 0)
    }
    const handleOffline = () => {
      if (pendingMutationRef.current || valueSignature(valueRef.current) !== savedSignatureRef.current) {
        persistLocalDraft()
        setAutosaveStatus('offline')
      }
    }
    const handlePageHide = () => {
      if (pendingMutationRef.current || valueSignature(valueRef.current) !== savedSignatureRef.current) {
        persistLocalDraft()
      }
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    window.addEventListener('pagehide', handlePageHide)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('pagehide', handlePageHide)
    }
  }, [clearServerTimer, conflictNote, performSave, persistLocalDraft, setAutosaveStatus])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearLocalDraftTimer()
      clearServerTimer()
      if (pendingMutationRef.current || valueSignature(valueRef.current) !== savedSignatureRef.current) {
        persistLocalDraft()
      }
    }
  }, [clearLocalDraftTimer, clearServerTimer, persistLocalDraft])

  const resetBaseline = useCallback((version: number, nextValue: EditableNote) => {
    versionRef.current = version
    savedSignatureRef.current = valueSignature(nextValue)
    pendingMutationRef.current = null
    setConflictNote(null)
    setError(null)
    setAutosaveStatus('saved')
    removeLocalNoteDraft(userScope, noteId)
  }, [noteId, setAutosaveStatus, userScope])

  const keepLocalAfterConflict = useCallback(async () => {
    let latest = conflictNote
    if (!latest) latest = await fetchLatest()
    if (!latest) {
      setError('Could not load the current note version. Try again.')
      return null
    }
    versionRef.current = latest.version
    // A 409 is a confirmed conflict. Choosing the local side resolves the old
    // mutation and starts a fresh idempotent save against the current version.
    pendingMutationRef.current = null
    persistLocalDraft()
    setConflictNote(null)
    setError(null)
    setAutosaveStatus('editing')
    return performSave(latest.version)
  }, [conflictNote, fetchLatest, performSave, persistLocalDraft, setAutosaveStatus])

  return {
    status,
    error,
    conflictNote,
    lastSavedAt,
    flush: performSave,
    fetchLatest,
    resetBaseline,
    keepLocalAfterConflict,
    persistLocalDraft,
  }
}
