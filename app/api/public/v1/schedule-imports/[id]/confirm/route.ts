import { ScheduleImports } from '@/lib/scheduleImport/service'

export const runtime = 'nodejs'

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return ScheduleImports.handle(request, (await context.params).id)
}
