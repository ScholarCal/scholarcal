import { batchStepWindow, describeBatchConflicts, type BatchConflictCheck, type BatchProposalStep } from './batchProposalConflicts'

export type Slot = { date: string; end_date: string; start_time: string; end_time: string }
export type Clash = { index: number; description: string; slot?: Slot }
export type Decision = { index: number; description: string; slot?: Slot }

// Reserve original times as well as alternatives so any combination is safe.
export function clashChoices(check: Extract<BatchConflictCheck, {status:'checked'}>, steps: BatchProposalStep[],
  hours: { dayStartHour: number; dayEndHour: number; bufferMinutes: number }): Clash[] {
  const occupied = [...(check.busy ?? []), ...check.windows.filter(w => !w.allDay).map(w => ({ start: +w.start, end: +w.end }))]
  const choices: Clash[] = []
  for (const w of check.windows) {
    const conflicts = check.conflicts.filter(c => c.proposed_step_id === w.stepId)
    if (!conflicts.length) continue
    const index = steps.findIndex(s => s.id === w.stepId)
    const choice: Clash = { index, description: describeBatchConflicts(conflicts, [w]) }
    choices.push(choice)
    if (check.unverifiedProviders.length || steps[index].params?.recurrence_rule) continue
    const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: w.timezone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' })
    const gap = hours.bufferMinutes * 60000
    for (let delay = 15; delay <= 7 * 1440; delay += 15) {
      const start = +w.start + delay * 60000
      const end = +w.end + delay * 60000
      if (occupied.some(o => start < o.end + gap && end + gap > o.start)) continue
      const [date,start_time] = fmt.format(start).split(' ')
      const [end_date,end_time] = fmt.format(end).split(' ')
      if (date !== end_date || Number(start_time.slice(0,2)) < hours.dayStartHour ||
          Number(end_time.slice(0,2)) + Number(end_time.slice(3))/60 > hours.dayEndHour) continue
      const slot = { date, end_date, start_time, end_time }
      const roundTrip = batchStepWindow({ ...steps[index], params: { ...steps[index].params, ...slot } })
      if (!roundTrip || +roundTrip.start !== start || +roundTrip.end !== end) continue
      choice.slot = slot
      occupied.push({ start, end })
      break
    }
  }
  return choices
}
