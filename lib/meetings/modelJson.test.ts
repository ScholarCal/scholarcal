import { describe, expect, it } from 'vitest'
import { parseModelJson } from './modelJson'

describe('parseModelJson', () => {
  it('TC-OAI-PJ-01: parses plain, fenced and prefixed JSON objects; rejects garbage', () => {
    expect(parseModelJson('{"a":1}')).toEqual({ a: 1 })
    expect(parseModelJson('```json\n{"a":2}\n```')).toEqual({ a: 2 })
    expect(parseModelJson('Here you go: {"a":3} thanks')).toEqual({ a: 3 })
    expect(parseModelJson('not json {{{')).toBeNull()
    expect(parseModelJson('[1,2]')).toBeNull()
    expect(parseModelJson(null)).toBeNull()
  })
})
