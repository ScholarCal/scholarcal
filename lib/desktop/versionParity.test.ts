import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { compareVersions as serverCompare } from './shellVersion'
import { compareVersions as cliCompare, updateNeed } from '../../packages/scholarcal-desktop-cli/lib/core.mjs'

const load = createRequire(import.meta.url)
const policy = load('../../electron/updatePolicy.js')

// The server, the Electron shell and the CLI each carry a copy of the version
// comparison (the shell and CLI cannot import TypeScript). This table pins all three.
const TABLE: [string, string, number][] = [
  ['1.0.0', '1.0.0', 0], ['1.0.1', '1.0.0', 1], ['1.9.0', '1.10.0', -1], ['2.0.0', '1.99.99', 1],
  ['1.0.0-beta.1', '1.0.0', -1], ['1.0.0-beta.2', '1.0.0-beta.10', -1], ['1.0.0-alpha', '1.0.0-alpha.1', -1],
  ['1.0.0-rc.1', '1.0.0-beta.9', 1], ['v1.2.3', '1.2.3', 0], ['1.0.0+build.5', '1.0.0', 0],
]

describe('version comparison parity (DSK-001, DSK-003, DSK-005)', () => {
  it.each(TABLE)('TC-DSK-VER-06: %s vs %s = %i everywhere', (a, b, expected) => {
    expect(serverCompare(a, b)).toBe(expected)
    expect(policy.compareVersions(a, b)).toBe(expected)
    expect(cliCompare(a, b)).toBe(expected)
  })

  it('TC-DSK-VER-07: shell and CLI agree on the minimum rule', () => {
    const release = { latest: '1.4.0', minimum: '1.2.0' }
    for (const [version, status] of [['1.1.0', 'update_required'], ['1.3.0', 'update_available'], ['1.4.0', 'current']]) {
      expect(policy.shellStatus(version, release)).toBe(status)
      expect(updateNeed(version, release)).toBe(status)
    }
    expect(updateNeed(null, release)).toBe('not_installed')
  })
})
