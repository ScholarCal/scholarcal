import { issuer, metadata, supported } from '@/lib/mcpOAuth/config'
export function GET() {
  return metadata({
    issuer,
    authorization_endpoint: issuer + '/oauth/authorize',
    token_endpoint: issuer + '/api/oauth/token',
    registration_endpoint: issuer + '/api/oauth/register',
    revocation_endpoint: issuer + '/api/oauth/revoke',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: true,
    scopes_supported: supported,
    authorization_response_iss_parameter_supported: true,
  })
}
