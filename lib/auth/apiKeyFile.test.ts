import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildApiKeyFile } from './apiKeyFile'

const reveal = {
  id: 'key-1',
  key: 'sc-' + 'a'.repeat(48),
  created_at: '2026-12-15T09:00:00Z',
  scopes: ['agent:read'],
  label: 'Private label',
}

describe('API-016 one-time credentials', () => {
  it('exports only the two env variables', () => {
    expect(buildApiKeyFile(reveal, 'env')).toMatchObject({
      name: 'scholarcal.env',
      contents: `SCHOLARCAL_API_KEY=${reveal.key}\nSCHOLARCAL_BASE_URL=https://scholarcal.com\n`,
    })
  })

  it('exports the actual grants and creation metadata without extra fields', () => {
    const file = buildApiKeyFile(reveal, 'json')
    expect(file.name).toBe('scholarcal-credentials.json')
    expect(JSON.parse(file.contents)).toEqual({
      api_key: reveal.key,
      base_url: 'https://scholarcal.com',
      mcp_url: 'https://scholarcal.com/api/mcp',
      scopes: reveal.scopes,
      key_id: reveal.id,
      created_at: reveal.created_at,
    })
  })
})

it('keeps download actions in the reveal and never adds the creation response to the list or web storage', () => {
  const settings = readFileSync('src/components/settings/ApiKeysSettings.tsx', 'utf8')
  const reveal = settings.slice(settings.indexOf('{createdKey && ('), settings.indexOf('Existing keys'))
  expect(reveal).toContain('Download key file')
  expect(reveal).toContain('setCreatedKey(null)')
  expect(settings.match(/Download key file/g)).toHaveLength(1)
  expect(settings).not.toMatch(/setKeys\(\(current\) => \[body|localStorage|sessionStorage|indexedDB/)
  expect(settings).toContain('URL.revokeObjectURL')
})
