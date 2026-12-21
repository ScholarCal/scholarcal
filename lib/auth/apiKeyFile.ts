type KeyReveal = {
  id: string
  key: string
  scopes: string[]
  created_at: string
}

const baseUrl = 'https://scholarcal.com'

export function buildApiKeyFile(reveal: KeyReveal, format: 'env' | 'json') {
  if (format === 'env') {
    return {
      name: 'scholarcal.env',
      contents: `SCHOLARCAL_API_KEY=${reveal.key}\nSCHOLARCAL_BASE_URL=${baseUrl}\n`,
    }
  }

  return {
    name: 'scholarcal-credentials.json',
    contents: JSON.stringify({
      api_key: reveal.key,
      base_url: baseUrl,
      mcp_url: `${baseUrl}/api/mcp`,
      scopes: reveal.scopes,
      key_id: reveal.id,
      created_at: reveal.created_at,
    }, null, 2) + '\n',
  }
}
