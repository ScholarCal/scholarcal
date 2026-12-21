import { describe, expect, it } from 'vitest'
import { answerIntentSchema } from './schema'

describe('answer intent', () => {
  it('TC-ANS-01: accepts a cited answer', () => {
    const parsed = answerIntentSchema.safeParse({
      action: 'answer',
      text: 'Avengers: Doomsday releases December 18, 2026.',
      sources: [{ title: 'marvel.com', url: 'https://www.marvel.com/movies/avengers-doomsday' }],
    })
    expect(parsed.success).toBe(true)
  })

  it('TC-ANS-02: accepts an answer with no sources, so non-search answers still fit', () => {
    // Not every answer comes from a lookup. The field is required but may be
    // empty; what must not happen is a caller forgetting the field entirely.
    expect(answerIntentSchema.safeParse({ action: 'answer', text: 'You have nothing on Friday.', sources: [] }).success)
      .toBe(true)
  })

  it('TC-ANS-03: rejects an answer with no text', () => {
    expect(answerIntentSchema.safeParse({ action: 'answer', text: '', sources: [] }).success).toBe(false)
    expect(answerIntentSchema.safeParse({ action: 'answer', sources: [] }).success).toBe(false)
  })

  it('TC-ANS-04: rejects a malformed source', () => {
    const missingUrl = answerIntentSchema.safeParse({
      action: 'answer',
      text: 'x',
      sources: [{ title: 'marvel.com' }],
    })
    expect(missingUrl.success).toBe(false)

    const notAUrl = answerIntentSchema.safeParse({
      action: 'answer',
      text: 'x',
      sources: [{ title: 'marvel.com', url: 'marvel dot com' }],
    })
    expect(notAUrl.success).toBe(false)
  })

  it('TC-ANS-05: omitting sources fails, so provenance is a deliberate choice', () => {
    expect(answerIntentSchema.safeParse({ action: 'answer', text: 'It is out in December.' }).success).toBe(false)
  })
})
