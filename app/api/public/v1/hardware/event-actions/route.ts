import { submit } from '@/lib/hardware/actions'

export function POST(request: Request) {
  return submit(request)
}
