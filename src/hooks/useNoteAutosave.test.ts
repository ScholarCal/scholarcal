import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { EditableNote } from '../components/notes/noteTypes'
import { EMPTY_NOTE_DOCUMENT } from '../components/notes/noteDocument'
import {
  canApplyConflictReload,
  createNoteMutationId,
  isRetryableNoteSaveStatus,
  noteDraftStorageKey,
  noteMutationForSave,
  readLocalNoteDraft,
  removeLocalNoteDraft,
  shouldReviewLocalNoteDraft,
  writeLocalNoteDraft,
  type PendingNoteMutation,
} from './useNoteAutosave'

class MemoryStorage {
  private values = new Map<string, string>()
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.values.set(key, value) }
  removeItem(key: string) { this.values.delete(key) }
  clear() { this.values.clear() }
}

const value: EditableNote = {
  title: 'Calculus',
  content_json: EMPTY_NOTE_DOCUMENT,
  content_markdown: '',
  course_name: 'MATH 101',
  tags: ['lecture'],
  is_pinned: false,
}

describe('note draft recovery', () => {
  const storage = new MemoryStorage()

  beforeEach(() => {
    storage.clear()
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { localStorage: storage },
    })
  })

  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'window')
  })

  it('isolates a draft by account and note while preserving the base version', () => {
    writeLocalNoteDraft('user-a', 'note-1', 7, value)

    expect(readLocalNoteDraft('user-a', 'note-1')).toMatchObject({
      noteId: 'note-1',
      baseVersion: 7,
      value: { title: 'Calculus', course_name: 'MATH 101' },
    })
    expect(readLocalNoteDraft('user-b', 'note-1')).toBeNull()
    expect(noteDraftStorageKey('user a', 'note/1')).toContain('user%20a.note%2F1')
  })

  it('removes acknowledged drafts and ignores malformed storage', () => {
    writeLocalNoteDraft('user-a', 'note-1', 7, value)
    removeLocalNoteDraft('user-a', 'note-1')
    expect(readLocalNoteDraft('user-a', 'note-1')).toBeNull()

    storage.setItem(noteDraftStorageKey('user-a', 'note-2'), '{bad json')
    expect(readLocalNoteDraft('user-a', 'note-2')).toBeNull()
  })

  it('persists a stable idempotency mutation with the offline snapshot', () => {
    const pendingMutation: PendingNoteMutation = {
      id: createNoteMutationId(),
      expectedVersion: 7,
      value,
    }
    writeLocalNoteDraft('user-a', 'note-1', 7, value, pendingMutation)

    expect(readLocalNoteDraft('user-a', 'note-1')?.pendingMutation).toEqual(pendingMutation)
    expect(pendingMutation.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    )

    const changedValue = { ...value, title: 'Calculus II' }
    expect(noteMutationForSave(pendingMutation, 8, changedValue)).toBe(pendingMutation)
  })

  it('requires review for a stale draft unless its pending mutation was acknowledged', () => {
    const pendingMutation: PendingNoteMutation = {
      id: '30000000-0000-4000-8000-000000000003',
      expectedVersion: 7,
      value,
    }
    writeLocalNoteDraft('user-a', 'note-1', 7, value, pendingMutation)
    const draft = readLocalNoteDraft('user-a', 'note-1')

    expect(shouldReviewLocalNoteDraft(8, null, draft)).toBe(true)
    expect(shouldReviewLocalNoteDraft(8, pendingMutation.id, draft)).toBe(false)
    expect(shouldReviewLocalNoteDraft(7, null, draft)).toBe(false)
  })

  it('releases invalid client snapshots but retries ambiguous failures idempotently', () => {
    expect(isRetryableNoteSaveStatus(400)).toBe(false)
    expect(isRetryableNoteSaveStatus(401)).toBe(false)
    expect(isRetryableNoteSaveStatus(422)).toBe(false)
    expect(isRetryableNoteSaveStatus(429)).toBe(true)
    expect(isRetryableNoteSaveStatus(500)).toBe(true)
    expect(isRetryableNoteSaveStatus(undefined)).toBe(true)
  })

  it('never replaces a conflict draft after an in-flight local edit', () => {
    expect(canApplyConflictReload(4, 4)).toBe(true)
    expect(canApplyConflictReload(4, 5)).toBe(false)
  })
})
