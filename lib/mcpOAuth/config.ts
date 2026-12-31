export const enabled = () => process.env.MCP_OAUTH_ENABLED === 'true'
export const issuer = 'https://scholarcal.com'
export const origins = [issuer, 'https://www.scholarcal.com']
export const resources = origins.map((o) => o + '/api/mcp')
export const scopes = ['agent:read', 'agent:write']
export const supported = [...scopes, 'offline_access']
export const accessSeconds = 3600
export const limit = 25
export function origin(req: Request) {
  return origins.find((o) => new URL(req.url).origin === o) ?? issuer
}
export function metadata(body: unknown) {
  return enabled()
    ? Response.json(body, {
        headers: { 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' },
      })
    : new Response(null, { status: 404 })
}
export function resourceMetadata(req: Request) {
  return metadata({
    resource: origin(req) + '/api/mcp',
    authorization_servers: [issuer],
    scopes_supported: scopes,
    bearer_methods_supported: ['header'],
    resource_name: 'ScholarCal',
  })
}
export function challenge(req: Request, sent: boolean) {
  return (
    'Bearer resource_metadata="' +
    origin(req) +
    '/.well-known/oauth-protected-resource/api/mcp", scope="' +
    scopes.join(' ') +
    '"' +
    (sent ? ', error="invalid_token"' : '')
  )
}
export function publicRoute(req: Request) {
  const path = new URL(req.url).pathname
  return path.startsWith('/api/public/v1/') || path === '/api/mcp'
}
