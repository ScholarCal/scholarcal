import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('keeps the roster requirements in the device table after the model routing IDs', () => {
  const read = (file: string) => readFileSync('docs/spec/' + file, 'utf8')
  const rows = read('device-agents.md').split('\n')
  const matrix = read('acceptance-matrix.md')
  const capabilities = read('capabilities.yaml')
  for (let n = 48; n <= 53; n++) {
    const id = 'DEV-0' + n
    const matches = rows.filter(row => row.startsWith('| `' + id + '`'))
    expect(matches).toHaveLength(1)
    expect(rows[rows.indexOf(matches[0]) - 1]).toMatch(/^\| `DEV-\d{3}`/)
    expect(matrix.split('`ACC-' + id + '`')).toHaveLength(2)
    expect(capabilities).toContain('"' + id + '"')
  }
  expect(read('MASTER_SPEC.md').match(/^- \[Device agents\]/gm)).toHaveLength(1)
})
