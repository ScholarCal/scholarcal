import { describe, expect, it } from 'vitest'
import {
  MEMBER_COLOR_FAMILIES,
  SHADES_PER_FAMILY,
  courseIndexIn,
  courseKeyFromTitle,
  derivedEventColor,
  familyBaseColor,
  isRenderableHex,
  memberColorFamily,
  shadeForCourse,
  shadeForCourseIndex,
  stableColorForGroup,
} from './eventColors'

/**
 * These guard the complaint that started this: on a shared calendar every event
 * rendered in one colour, so you could not tell whose class was whose, and one
 * person's courses were indistinguishable from each other.
 */

const HANNA = '11111111-1111-4111-8111-111111111111'
const ETHAN = '22222222-2222-4222-8222-222222222222'

describe('memberColorFamily', () => {
  it('TC-COL-01: two members of a calendar never share a family', () => {
    const roster = [HANNA, ETHAN]
    expect(memberColorFamily(HANNA, roster).id).not.toBe(memberColorFamily(ETHAN, roster).id)
  })

  it('TC-COL-02: every member is distinct up to the size of the palette', () => {
    const roster = Array.from({ length: MEMBER_COLOR_FAMILIES.length }, (_, i) => `user-${i}`)
    const families = roster.map((id) => memberColorFamily(id, roster).id)
    expect(new Set(families).size).toBe(MEMBER_COLOR_FAMILIES.length)
  })

  it('TC-COL-03: assignment does not depend on the order the roster arrives in', () => {
    const forward = memberColorFamily(ETHAN, [HANNA, ETHAN])
    const reversed = memberColorFamily(ETHAN, [ETHAN, HANNA])
    expect(forward.id).toBe(reversed.id)
  })

  it('TC-COL-04: a duplicated roster entry does not shift anyone', () => {
    expect(memberColorFamily(ETHAN, [HANNA, ETHAN, ETHAN]).id)
      .toBe(memberColorFamily(ETHAN, [HANNA, ETHAN]).id)
  })

  it('TC-COL-05: falls back to a stable hash when there is no roster', () => {
    // A personal calendar, or a member list we could not load. A slightly wrong
    // colour beats no colour, but it still has to be the same one every time.
    const first = memberColorFamily(ETHAN)
    expect(memberColorFamily(ETHAN).id).toBe(first.id)
    expect(memberColorFamily(ETHAN, []).id).toBe(first.id)
  })

  it('TC-COL-06: falls back to the hash for someone missing from the roster', () => {
    expect(memberColorFamily('stranger', [HANNA, ETHAN]).id)
      .toBe(memberColorFamily('stranger').id)
  })
})

describe('shadeForCourseIndex — the guaranteed-distinct path', () => {
  const family = MEMBER_COLOR_FAMILIES[0]

  it('TC-COL-07: a full semester of courses is fully distinct', () => {
    // The whole point of the request. Hashing cannot promise this — six slots
    // and four courses is already a 72% chance that two of them match — so the
    // route supplies a stable ordering and we index into it.
    const shades = Array.from({ length: SHADES_PER_FAMILY }, (_, i) => shadeForCourseIndex(family, i))
    expect(new Set(shades).size).toBe(SHADES_PER_FAMILY)
  })

  it('TC-COL-08: real course codes are distinct via courseIndexIn', () => {
    const courses = ['BSC1010', 'MAC2311', 'ENC1101', 'CHM1045', 'PSY2012']
    const shades = courses.map((course) =>
      shadeForCourseIndex(family, courseIndexIn(course, courses)))
    expect(new Set(shades).size).toBe(courses.length)
  })

  it('TC-COL-09: the ordering ignores the order the caller collected them in', () => {
    const forward = ['BSC1010', 'MAC2311', 'ENC1101']
    const shuffled = ['ENC1101', 'BSC1010', 'MAC2311']
    for (const course of forward) {
      expect(courseIndexIn(course, forward)).toBe(courseIndexIn(course, shuffled))
    }
  })

  it('TC-COL-10: reports an absent course so the caller can fall back', () => {
    expect(courseIndexIn('CHM1045', ['BSC1010', 'MAC2311'])).toBe(-1)
  })

  it('TC-COL-11: wraps rather than throwing past the palette', () => {
    expect(shadeForCourseIndex(family, SHADES_PER_FAMILY)).toBe(shadeForCourseIndex(family, 0))
    expect(shadeForCourseIndex(family, -1)).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('shadeForCourse — the hash fallback', () => {
  const family = MEMBER_COLOR_FAMILIES[0]

  it('TC-COL-12: a course keeps its shade across calls', () => {
    // The calendar loads a window at a time; a shade that changed as you paged
    // between months would read as a bug.
    expect(shadeForCourse(family, 'BSC1010')).toBe(shadeForCourse(family, 'BSC1010'))
  })

  it('TC-COL-13: the same course reads differently for different members', () => {
    const hannaShade = shadeForCourse(memberColorFamily(HANNA, [HANNA, ETHAN]), 'BSC1010')
    const ethanShade = shadeForCourse(memberColorFamily(ETHAN, [HANNA, ETHAN]), 'BSC1010')
    expect(hannaShade).not.toBe(ethanShade)
  })
})

describe('hex output', () => {
  it('TC-COL-14: every generated colour is 6-digit hex', () => {
    // The web views build translucency by concatenating an alpha suffix onto
    // this string, which only produces a valid colour for the 6-digit form.
    const generated = [
      ...MEMBER_COLOR_FAMILIES.map(familyBaseColor),
      ...MEMBER_COLOR_FAMILIES.flatMap((family) =>
        ['a', 'bb', 'ccc', 'dddd', 'eeeee', 'ffffff'].map((key) => shadeForCourse(family, key))),
      ...['x', 'y', 'z'].map(stableColorForGroup),
      derivedEventColor({ userId: ETHAN, courseKey: 'BSC1010' }),
      derivedEventColor({ userId: ETHAN }),
    ]
    for (const color of generated) {
      expect(color).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  it('TC-COL-15: isRenderableHex rejects the forms that break the alpha suffix', () => {
    expect(isRenderableHex('#3b82f6')).toBe(true)
    expect(isRenderableHex('#abc')).toBe(false)
    expect(isRenderableHex('#3b82f6ff')).toBe(false)
    expect(isRenderableHex(null)).toBe(false)
    expect(isRenderableHex('not a colour')).toBe(false)
  })
})

describe('derivedEventColor', () => {
  const roster = [HANNA, ETHAN]

  it('TC-COL-16: an event with no course still reads as its owner', () => {
    expect(derivedEventColor({ userId: ETHAN, memberIds: roster }))
      .toBe(familyBaseColor(memberColorFamily(ETHAN, roster)))
  })

  it('TC-COL-17: a blank course key is treated as no course', () => {
    expect(derivedEventColor({ userId: ETHAN, courseKey: '  ', memberIds: roster }))
      .toBe(derivedEventColor({ userId: ETHAN, memberIds: roster }))
  })

  it('TC-COL-18: two members’ events never collide, course or not', () => {
    const hanna = derivedEventColor({ userId: HANNA, courseKey: 'CHM1045', memberIds: roster })
    const ethan = derivedEventColor({ userId: ETHAN, courseKey: 'CHM1045', memberIds: roster })
    expect(hanna).not.toBe(ethan)
  })

  it('TC-COL-19: a supplied course list makes one member’s courses fully distinct', () => {
    const courses = ['BSC1010', 'MAC2311', 'ENC1101', 'CHM1045', 'PSY2012']
    const shades = courses.map((courseKey) =>
      derivedEventColor({ userId: ETHAN, courseKey, memberIds: roster, courseKeys: courses }))
    expect(new Set(shades).size).toBe(courses.length)
  })

  it('TC-COL-20: falls back to the hash for a course missing from the list', () => {
    const courses = ['BSC1010', 'MAC2311']
    expect(derivedEventColor({ userId: ETHAN, courseKey: 'NEW101', memberIds: roster, courseKeys: courses }))
      .toBe(derivedEventColor({ userId: ETHAN, courseKey: 'NEW101', memberIds: roster }))
  })
})

describe('courseKeyFromTitle', () => {
  it('TC-COL-22: groups the meetings of one course together', () => {
    // The importer used to hash the whole title, so these two got unrelated
    // colours despite being the same class.
    expect(courseKeyFromTitle('MATH 221 Lecture')).toBe('MATH221')
    expect(courseKeyFromTitle('MATH 221 Discussion')).toBe('MATH221')
  })

  it('TC-COL-23: handles the common code spellings', () => {
    expect(courseKeyFromTitle('BSC1010')).toBe('BSC1010')
    expect(courseKeyFromTitle('MAC 2311')).toBe('MAC2311')
    expect(courseKeyFromTitle('CHM-1045L Lab')).toBe('CHM1045L')
    expect(courseKeyFromTitle('  enc1101 essay workshop ')).toBe('ENC1101')
  })

  it('TC-COL-24: keeps distinct courses distinct', () => {
    expect(courseKeyFromTitle('BSC1010')).not.toBe(courseKeyFromTitle('BSC1011'))
    expect(courseKeyFromTitle('CHM1045')).not.toBe(courseKeyFromTitle('CHM1045L'))
  })

  it('TC-COL-25: returns null rather than inventing a course', () => {
    expect(courseKeyFromTitle('Dentist appointment')).toBeNull()
    expect(courseKeyFromTitle('Trip to Chicago')).toBeNull()
    expect(courseKeyFromTitle('')).toBeNull()
    expect(courseKeyFromTitle(null)).toBeNull()
  })
})

describe('stableColorForGroup', () => {
  it('TC-COL-21: stays stable, which the two old copies did not', () => {
    // There were two implementations with different palette lengths, so the same
    // key produced different colours at import time and at read time.
    expect(stableColorForGroup('canvas')).toBe(stableColorForGroup('canvas'))
    expect(stableColorForGroup('canvas')).not.toBe(stableColorForGroup('google'))
  })
})
