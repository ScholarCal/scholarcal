import { isIP } from 'node:net'

export type UrlSafetyResult = { ok: true } | { ok: false; error: string }

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false
  const [a, b] = parts
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

export function validateMcpServerUrl(raw: string, options: { allowLocalhost?: boolean } = {}): UrlSafetyResult {
  let url: URL
  try { url = new URL(raw) } catch { return { ok: false, error: 'Server URL is invalid' } }
  if (url.username || url.password) return { ok: false, error: 'Credentials are not allowed in the server URL' }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const local = host === 'localhost' || host.endsWith('.localhost')
  if (local && options.allowLocalhost && url.protocol === 'http:') return { ok: true }
  if (url.protocol !== 'https:') return { ok: false, error: 'MCP server URL must use HTTPS' }
  if (local || host === '::1' || host === '0:0:0:0:0:0:0:1') return { ok: false, error: 'Local MCP hosts are not allowed' }
  if (isIP(host) === 4 && isPrivateIpv4(host)) return { ok: false, error: 'Private MCP hosts are not allowed' }
  if (isIP(host) === 6 && (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:'))) {
    return { ok: false, error: 'Private MCP hosts are not allowed' }
  }
  return { ok: true }
}
