import { route } from '@/lib/contracts/http'

export const dynamic = 'force-dynamic'
export const GET = route('list', true)
export const POST = route('send', true)
