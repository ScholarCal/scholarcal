import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

export const runtime = 'nodejs'
export const dynamic = 'force-static'

const openApiPath = resolve(process.cwd(), 'docs/api/scholarcal-openapi.yaml')

export async function GET() {
  const document = await readFile(openApiPath, 'utf8')
  return new Response(document, {
    headers: {
      'Content-Type': 'application/yaml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
