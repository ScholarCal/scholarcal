import { ScheduleImports } from '@/lib/scheduleImport/service'

export const runtime = 'nodejs'

export function POST(request: Request) {
  return ScheduleImports.handle(request)
}
