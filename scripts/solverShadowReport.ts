// Run in its own process with npx tsx scripts/solverShadowReport.ts.
// The legacy negotiation finder uses process-local Date and one hours pair.
// Supply each local day's exact bounds and expand both busy lists by the buffer.
import { readFileSync } from 'node:fs'
import { findAlternativeTimes, type TimeSlot } from '../lib/gatekeeper/alternativeFinder'
import { compareSlots } from '../lib/scheduling/agentSolver'
import { solveSchedule, type SolveRequest } from '../lib/scheduling/solver'

const iso = (ms: number) => new Date(ms).toISOString()
function legacy(r: SolveRequest) {
  process.env.TZ = r.timezone
  const slots: TimeSlot[] = []
  const busy = [...r.busy, ...(r.counterpartyBusy ?? [])].map(b => ({
    start_time: iso(Date.parse(b.start) - r.bufferMinutes * 60000),
    end_time: iso(Date.parse(b.end) + r.bufferMinutes * 60000),
  }))
  const day = new Date(r.window.start)
  day.setHours(0, 0, 0, 0)
  const limit = r.maxResults ?? 10
  while (day.getTime() < Date.parse(r.window.end) && slots.length < limit) {
    const weekday = day.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase()
    const hours = Object.entries(r.workingHours).find(([k]) => k.toLowerCase() === weekday)?.[1]
    if (hours) {
      const at = (time: string) => {
        const [h, m, s = 0] = time.split(':').map(Number)
        return new Date(day).setHours(h, m, s, 0)
      }
      const start = Math.max(at(hours.start), Date.parse(r.window.start))
      const end = Math.min(at(hours.end), Date.parse(r.window.end))
      if (start < end) slots.push(...findAlternativeTimes(busy, r.durationMinutes,
        { start: iso(start), end: iso(end) },
        { workingHoursStart: 0, workingHoursEnd: 24, excludeWeekends: false, maxResults: limit - slots.length }))
    }
    day.setDate(day.getDate() + 1)
  }
  return slots
}

const stats = { fixtures: 150, invalid: 0, compared: 0, exact: 0, sameAvailability: 0,
  missing: 0, extra: 0, reordered: 0, noSlotDisagreements: 0 }
const disagreements: string[] = []
for (let i = 1; i <= stats.fixtures; i++) {
  const id = String(i).padStart(3, '0')
  const read = (kind: string) => JSON.parse(readFileSync(
    'lib/scheduling/solver/__fixtures__/haskell/' + id + '.' + kind + '.json', 'utf8'))
  const request = read('request')
  const result = solveSchedule(request)
  if (result.status !== read('response').status) throw new Error('Unexpected status ' + id)
  if (result.status === 'error') {
    stats.invalid++
    continue
  }
  const diff = compareSlots(legacy(request), result.status === 'ok' ? result.slots : [])
  stats.compared++
  if (!diff.missing && !diff.extra && !diff.reordered) stats.exact++
  if (!diff.noSlotDisagreements) stats.sameAvailability++
  else disagreements.push(id)
  for (const k of Object.keys(diff) as (keyof typeof diff)[]) if (diff[k]) stats[k]++
}
console.log(JSON.stringify({ ...stats, disagreements }, null, 2))
