import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const manifest = JSON.parse(
  readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'),
) as {
  content_scripts?: Array<{ matches?: string[] }>
  host_permissions?: string[]
  permissions?: string[]
  externally_connectable?: { matches?: string[] }
}

describe('ScholarCal extension manifest', () => {
  it('loads the route-aware Canvas adapter early enough for SPA navigation', () => {
    expect(manifest.content_scripts?.[0]?.matches).toContain('*://*.instructure.com/*')
    expect(manifest.host_permissions).toContain('*://*.instructure.com/*')
  })

  it('allows local app APIs and the local authentication handoff', () => {
    expect(manifest.host_permissions).toContain('http://localhost/*')
    expect(manifest.host_permissions).toContain('http://127.0.0.1/*')
    expect(manifest.externally_connectable?.matches).toContain('http://localhost/*')
    expect(manifest.externally_connectable?.matches).toContain('http://127.0.0.1/*')
  })

  it('allows only the canonical HTTPS production app origin', () => {
    expect(manifest.host_permissions).toContain('https://scholarcal.com/*')
    expect(manifest.externally_connectable?.matches).toContain('https://scholarcal.com/*')
    expect(manifest.host_permissions).not.toContain('http://scholarcal.com/*')
  })

  it('keeps checkout and payment-provider access outside the extension', () => {
    expect(manifest.permissions).not.toContain('payments')
    expect(manifest.host_permissions?.join('\n')).not.toMatch(/stripe|checkout/i)
  })
})
