import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

export const runtime = 'nodejs'
export const dynamic = 'force-static'

const skillPath = resolve(process.cwd(), 'skills/scholarcal/SKILL.md')

export async function GET() {
  const markdown = await readFile(skillPath, 'utf8')
  return new Response(markdown, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
