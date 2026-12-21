import { afterEach, describe, expect, it } from 'vitest'
import { isAllowedExtensionId, serializeForInlineScript } from './route'

const EXTENSION_ID = 'a'.repeat(32)
const originalAllowlist = process.env.SCHOLARCAL_CHROME_EXTENSION_IDS

afterEach(() => {
  if (originalAllowlist === undefined) delete process.env.SCHOLARCAL_CHROME_EXTENSION_IDS
  else process.env.SCHOLARCAL_CHROME_EXTENSION_IDS = originalAllowlist
})

describe('extension authentication handoff safeguards', () => {
  it('allows unpacked extension IDs only on local development hosts', () => {
    delete process.env.SCHOLARCAL_CHROME_EXTENSION_IDS

    expect(isAllowedExtensionId(EXTENSION_ID, 'http://localhost:3001/auth/extension-callback')).toBe(true)
    expect(isAllowedExtensionId(EXTENSION_ID, 'https://scholarcal.com/auth/extension-callback')).toBe(false)
  })

  it('requires an explicit server-side production allowlist', () => {
    process.env.SCHOLARCAL_CHROME_EXTENSION_IDS = `${'b'.repeat(32)}, ${EXTENSION_ID}`

    expect(isAllowedExtensionId(EXTENSION_ID, 'https://scholarcal.com/auth/extension-callback')).toBe(true)
    expect(isAllowedExtensionId('not-an-extension', 'https://scholarcal.com/auth/extension-callback')).toBe(false)
  })

  it('serializes user metadata without allowing an inline script breakout', () => {
    const metadata = { display_name: '</script><script>alert(1)</script>&\u2028' }
    const serialized = serializeForInlineScript(metadata)

    expect(serialized).not.toContain('<')
    expect(serialized).not.toContain('>')
    expect(serialized).not.toContain('&')
    expect(serialized).not.toContain('\u2028')
    expect(JSON.parse(serialized)).toEqual(metadata)
  })
})
