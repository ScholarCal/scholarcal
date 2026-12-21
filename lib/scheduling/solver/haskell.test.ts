import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { solveSchedule } from './index'

const read = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, '__fixtures__/haskell', name + '.json'), 'utf8'))

// The CLI and Zod describe the same invalid field in different words.
function errorKind(message: string) {
  return message.replace('Unknown IANA timezone', 'timezone')
    .replace('Invalid timezone', 'timezone')
    .replace('Invalid search window', 'window')
    .replace('Invalid primary busy interval', 'busy')
    .replace('Invalid counterparty busy interval', 'counterpartyBusy')
    .replace(/^Invalid JSON request: Error in \$\./, '').split(/[. :]/)[0]
}

it.each(Array.from({ length: 150 }, (_, i) => String(i + 1).padStart(3, '0')))(
  'matches Haskell fixture %s', (id) => {
    const expected = read(id + '.response')
    const actual = solveSchedule(read(id + '.request'))
    expect(actual.status).toBe(expected.status)
    if (actual.status === 'error') {
      expect(errorKind(actual.error)).toBe(errorKind(expected.error))
    } else {
      expect(actual).toEqual(expected)
    }
  }
)
