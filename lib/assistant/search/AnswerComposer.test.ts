import { describe, expect, it } from 'vitest'
import { AnswerComposer } from './AnswerComposer'

const composer = new AnswerComposer()

/** Shape actually returned by the hosted search tool in production. */
const REAL_LOOKUP =
  'Avengers: Doomsday is scheduled for theatrical release on December 18, 2026 ' +
  '([marvel.com](https://www.marvel.com/movies/avengers-doomsday)).'

describe('composing an answer', () => {
  it('TC-AC-01: a successful lookup becomes an answer intent carrying its text', () => {
    const intent = composer.compose({ ok: true, content: REAL_LOOKUP })
    expect(intent?.action).toBe('answer')
    expect(intent?.text).toContain('December 18, 2026')
  })

  it('TC-AC-02: the citation survives as a structured source', () => {
    const intent = composer.compose({ ok: true, content: REAL_LOOKUP })
    expect(intent?.sources).toEqual([
      { title: 'marvel.com', url: 'https://www.marvel.com/movies/avengers-doomsday' },
    ])
  })

  it('TC-AC-03: the links stay inline, so the reply reads as the lookup wrote it', () => {
    // Stripping citations out of the prose would make the answer less useful
    // than the raw result; `sources` is for display, not a replacement.
    const intent = composer.compose({ ok: true, content: REAL_LOOKUP })
    expect(intent?.text).toContain('marvel.com')
  })
})

describe('failed lookups do not become answers', () => {
  it('TC-AC-04: a failed lookup composes nothing', () => {
    // An `answer` with no fact behind it is the exact outcome this avoids.
    expect(composer.compose({ ok: false, error: 'Web lookup took too long.' })).toBeNull()
  })

  it('TC-AC-05: whitespace-only content composes nothing', () => {
    expect(composer.compose({ ok: true, content: '   \n  ' })).toBeNull()
  })
})

describe('a question must not write to the calendar', () => {
  const lookup = { ok: true, content: REAL_LOOKUP } as const

  it('TC-AC-17: a create intent returned for a question is replaced by an answer', () => {
    // The failure this prevents: "when is Avengers Doomsday out?" silently
    // putting an event on the calendar, committed with no confirmation step.
    const coerced = composer.coerceToAnswer({
      parsed: { action: 'create', event: { title: 'Avengers: Doomsday', date: '2026-12-18' } },
      assistantMessage: 'Avengers: Doomsday releases December 18, 2026 (marvel.com).',
      lookup,
    })
    expect(coerced?.action).toBe('answer')
    expect(coerced?.text).toContain('December 18, 2026')
  })

  it('TC-AC-18: the citation is carried onto the coerced answer', () => {
    const coerced = composer.coerceToAnswer({ parsed: { action: 'create' }, assistantMessage: 'It is out in December.', lookup })
    expect(coerced?.sources).toEqual([
      { title: 'marvel.com', url: 'https://www.marvel.com/movies/avengers-doomsday' },
    ])
  })

  it('TC-AC-19: an intent that is already an answer is left alone', () => {
    const parsed = { action: 'answer', text: 'Out December 18, 2026.', sources: [] }
    expect(composer.coerceToAnswer({ parsed, assistantMessage: 'x', lookup })).toBeNull()
  })

  it('TC-AC-20: with no prose the lookup itself becomes the answer', () => {
    const coerced = composer.coerceToAnswer({ parsed: null, assistantMessage: '   ', lookup })
    expect(coerced?.text).toBe(REAL_LOOKUP)
  })

  it('TC-AC-21: with neither prose nor a usable lookup it defers to the caller', () => {
    // Returning an empty answer would be worse than the caller's own failure
    // path, which at least tells the user what went wrong.
    const coerced = composer.coerceToAnswer({
      parsed: { action: 'create' },
      assistantMessage: '',
      lookup: { ok: false, error: 'Web lookup took too long.' },
    })
    expect(coerced).toBeNull()
  })
})

describe('rendering for a plain-text chat bubble', () => {
  it('TC-AC-14: markdown link syntax never reaches the user verbatim', () => {
    // The chat has no markdown renderer, so `[marvel.com](https://…)` would be
    // shown literally.
    const intent = composer.compose({ ok: true, content: REAL_LOOKUP })!
    const rendered = composer.render(intent)
    expect(rendered).not.toContain('](')
    expect(rendered).toContain('(marvel.com)')
  })

  it('TC-AC-15: the URLs are still listed, so the claim stays checkable', () => {
    const intent = composer.compose({ ok: true, content: REAL_LOOKUP })!
    expect(composer.render(intent)).toContain('https://www.marvel.com/movies/avengers-doomsday')
  })

  it('TC-AC-16: an answer with no sources gets no empty Sources block', () => {
    expect(composer.render({ text: 'The library closes at 9pm.', sources: [] }))
      .toBe('The library closes at 9pm.')
  })
})

describe('extracting sources', () => {
  it('TC-AC-06: collects several distinct citations', () => {
    const content =
      'The Miami Heat host New Orleans on October 8, 2026 ' +
      '([ticketmaster.com](https://www.ticketmaster.com/heat)) and Orlando on October 11 ' +
      '([nba.com](https://www.nba.com/heat/schedule)).'
    expect(composer.extractSources(content).map((source) => source.title))
      .toEqual(['ticketmaster.com', 'nba.com'])
  })

  it('TC-AC-07: the same URL cited twice appears once', () => {
    const content = '[a](https://example.com/x) and again [b](https://example.com/x)'
    expect(composer.extractSources(content)).toHaveLength(1)
  })

  it('TC-AC-08: a bare URL is cited under its host', () => {
    const sources = composer.extractSources('See https://www.espn.com/nba/schedule for the full list.')
    expect(sources).toEqual([{ title: 'espn.com', url: 'https://www.espn.com/nba/schedule' }])
  })

  it('TC-AC-09: a bare URL already inside a markdown link is not double counted', () => {
    expect(composer.extractSources('[marvel.com](https://www.marvel.com/x)')).toHaveLength(1)
  })

  it('TC-AC-10: prose with no links yields no sources rather than failing', () => {
    const intent = composer.compose({ ok: true, content: 'The library closes at 9pm.' })
    expect(intent?.sources).toEqual([])
    expect(intent?.text).toBe('The library closes at 9pm.')
  })

  it('TC-AC-11: trailing sentence punctuation is not captured as part of the URL', () => {
    const sources = composer.extractSources('Details at https://www.nba.com/schedule.')
    expect(sources[0].url).toBe('https://www.nba.com/schedule')
  })

  it('TC-AC-12: a long citation list is capped', () => {
    const content = Array.from({ length: 9 }, (_, i) => `[s${i}](https://example.com/${i})`).join(' ')
    expect(composer.extractSources(content)).toHaveLength(5)
  })

  it('TC-AC-13: a malformed link is skipped rather than throwing', () => {
    const sources = composer.extractSources('[broken](notaurl) but [ok](https://example.com/y)')
    expect(sources).toEqual([{ title: 'ok', url: 'https://example.com/y' }])
  })
})
