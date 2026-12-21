import { describe, expect, it } from 'vitest'
import { validateMcpServerUrl } from './urlSafety'

describe('validateMcpServerUrl', () => {
  it('accepts public HTTPS endpoints', () => {
    expect(validateMcpServerUrl('https://mcp.example.com/rpc')).toEqual({ ok: true })
  })

  it('rejects credentials, non-HTTPS, and private hosts', () => {
    expect(validateMcpServerUrl('https://user:pass@example.com')).toMatchObject({ ok: false })
    expect(validateMcpServerUrl('http://mcp.example.com')).toMatchObject({ ok: false })
    expect(validateMcpServerUrl('https://127.0.0.1/rpc')).toMatchObject({ ok: false })
    expect(validateMcpServerUrl('https://169.254.169.254/latest')).toMatchObject({ ok: false })
  })

  it('allows localhost HTTP only when explicitly enabled', () => {
    expect(validateMcpServerUrl('http://localhost:3002/rpc', { allowLocalhost: true })).toEqual({ ok: true })
  })
})
