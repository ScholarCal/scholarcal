import { describe, expect, it } from 'vitest'
import {
  UNIVERSITIES,
  guessCanvasHost,
  looksLikeDomain,
  resolveCanvasHost,
  searchUniversities,
} from './universitySearch'

describe('searchUniversities', () => {
  it('TC-UNI-1: a partial second word still finds the school', () => {
    // The reported case: typing "florida at" should surface Florida Atlantic.
    const names = searchUniversities('florida at').map((university) => university.name)
    expect(names[0]).toBe('Florida Atlantic University')
  })

  it('TC-UNI-2: an acronym finds it, because that is what people type', () => {
    expect(searchUniversities('FAU')[0].canvas).toBe('canvas.fau.edu')
    expect(searchUniversities('ucla')[0].name).toBe('University of California, Los Angeles')
  })

  it('TC-UNI-3: word order does not matter', () => {
    // Nobody types an institution's name in its official order reliably.
    expect(searchUniversities('atlantic florida')[0].name).toBe('Florida Atlantic University')
  })

  it('TC-UNI-4: every term must appear, so a query does not match the whole state', () => {
    // "florida tech" must not return every school with Florida in its name.
    for (const match of searchUniversities('florida tech')) {
      expect(match.name.toLowerCase()).toContain('tech')
    }
  })

  it('TC-UNI-5: an exact acronym outranks a school that merely contains the letters', () => {
    expect(searchUniversities('UF')[0].name).toBe('University of Florida')
  })

  it('TC-UNI-6: nothing typed means nothing suggested', () => {
    expect(searchUniversities('')).toEqual([])
    expect(searchUniversities('   ')).toEqual([])
  })

  it('TC-UNI-7: an unknown school returns nothing rather than a wrong guess', () => {
    // A confident wrong answer would send someone to another school's Canvas.
    expect(searchUniversities('zzzz university of nowhere')).toEqual([])
  })

  it('TC-UNI-8: results are capped so the list stays readable on a phone', () => {
    expect(searchUniversities('university', 4).length).toBeLessThanOrEqual(4)
  })

  it('TC-UNI-9: punctuation and case are ignored', () => {
    expect(searchUniversities('texas a&m')[0].name).toBe('Texas A&M University')
    expect(searchUniversities('TEXAS A&M')[0].name).toBe('Texas A&M University')
  })
})

describe('the dataset', () => {
  it('TC-UNI-10: every entry has a plausible Canvas host and a unique name', () => {
    for (const university of UNIVERSITIES) {
      expect(university.canvas).toMatch(/^[a-z0-9.-]+\.[a-z]{2,}$/)
      expect(university.canvas).not.toMatch(/^https?:/)
      expect(university.name.length).toBeGreaterThan(3)
    }
    expect(new Set(UNIVERSITIES.map((u) => u.name)).size).toBe(UNIVERSITIES.length)
  })
})

describe('looksLikeDomain', () => {
  it('TC-UNI-11: tells a typed address apart from a typed name', () => {
    expect(looksLikeDomain('canvas.fau.edu')).toBe(true)
    expect(looksLikeDomain('https://canvas.fau.edu')).toBe(true)
    expect(looksLikeDomain('Florida Atlantic')).toBe(false)
    expect(looksLikeDomain('')).toBe(false)
  })
})

describe('resolveCanvasHost', () => {
  it('TC-UNI-12: a school’s main domain resolves to its Canvas host', () => {
    // Typing fau.edu used to open fau.edu/calendar — the university's public
    // events page, not Canvas.
    expect(resolveCanvasHost('fau.edu')).toBe('canvas.fau.edu')
    expect(resolveCanvasHost('https://fau.edu/')).toBe('canvas.fau.edu')
  })

  it('TC-UNI-13: a Canvas host already typed is left alone', () => {
    expect(resolveCanvasHost('canvas.fau.edu')).toBe('canvas.fau.edu')
    expect(resolveCanvasHost('fiu.instructure.com')).toBe('fiu.instructure.com')
  })

  it('TC-UNI-14: the shared vendor domain is not treated as a school', () => {
    // Every instructure.com host ends with it, so matching on it would hand
    // back whichever school happened to be first in the list.
    expect(resolveCanvasHost('instructure.com')).toBe('instructure.com')
  })

  it('TC-UNI-15: an unknown address is passed through untouched', () => {
    expect(resolveCanvasHost('canvas.someschool.edu')).toBe('canvas.someschool.edu')
    expect(resolveCanvasHost('')).toBe('')
  })
})

describe('guessCanvasHost', () => {
  it('TC-UNI-16: a known school is resolved, not guessed', () => {
    expect(guessCanvasHost('fau.edu')).toEqual({ host: 'canvas.fau.edu', guessed: false })
  })

  it('TC-UNI-17: a school we do not know still gets somewhere, marked as a guess', () => {
    // The list cannot cover every institution on earth. Saying "I think it is
    // this, correct me" beats refusing, and beats inventing a list entry.
    expect(guessCanvasHost('unknownuni.ac.uk')).toEqual({
      host: 'canvas.unknownuni.ac.uk',
      guessed: true,
    })
  })

  it('TC-UNI-18: an address that already looks like Canvas is taken at its word', () => {
    expect(guessCanvasHost('canvas.someplace.edu')).toEqual({ host: 'canvas.someplace.edu', guessed: false })
    expect(guessCanvasHost('someplace.instructure.com')).toEqual({ host: 'someplace.instructure.com', guessed: false })
  })

  it('TC-UNI-19: something that is not a domain gets no guess at all', () => {
    expect(guessCanvasHost('Florida Atlantic')).toBeNull()
    expect(guessCanvasHost('')).toBeNull()
  })
})

describe('international coverage', () => {
  it('TC-UNI-20: schools outside the US are findable', () => {
    expect(searchUniversities('melbourne')[0].name).toBe('University of Melbourne')
    expect(searchUniversities('toronto')[0].name).toBe('University of Toronto')
    expect(searchUniversities('NUS')[0].name).toBe('National University of Singapore')
    expect(searchUniversities('KTH')[0].canvas).toBe('canvas.kth.se')
  })
})
