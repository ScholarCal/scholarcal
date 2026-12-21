import { describe, expect, it } from 'vitest'
import { inferDraftCurrentRevision } from './noteDraftRecovery'

const snapshot = {
  title: 'Calculus',
  courseName: 'MATH 101',
  tags: ['limits'],
  content: { type: 'doc', content: [{ type: 'paragraph' }] },
}

describe('native note draft revision recovery', () => {
  it('keeps an explicitly persisted current revision newer than an in-flight save', () => {
    expect(inferDraftCurrentRevision({
      ...snapshot,
      currentRevision: 7,
      pendingSave: { revision: 5, snapshot },
    })).toBe(7)
  })

  it('infers unsaved follow-up work in legacy drafts from differing snapshots', () => {
    expect(inferDraftCurrentRevision({
      ...snapshot,
      title: 'Calculus — updated',
      pendingSave: { revision: 5, snapshot },
    })).toBe(6)
  })

  it('does not invent follow-up work when a legacy draft matches its pending save', () => {
    expect(inferDraftCurrentRevision({
      ...snapshot,
      pendingSave: { revision: 5, snapshot },
    })).toBe(5)
  })
})
