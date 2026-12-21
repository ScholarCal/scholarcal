import { GET as getCanonicalSkill } from '../skill.md/route'

export const runtime = 'nodejs'
export const dynamic = 'force-static'

export async function GET() {
  return getCanonicalSkill()
}
