type Kind = 'range' | 'explicit' | 'loose' | 'none' | 'past' | 'duration' | 'ambiguous' | 'conflict' | 'recurring'
type Input = [Kind, string, number?]
const individual: Input[] = [
  ['explicit','Dentist tomorrow at 2pm'],
  ['explicit','Add lunch Friday noon and run at 5pm',2],
  ['explicit','Saturday yoga 8am, brunch 11am, museum 3pm',3],
  ['explicit','Reserve telescope time May 8 2055 at 9pm'],
  ['explicit','appt nxt mon 2pm 30m'],
  ['loose','gym tmrw evening'],
  ['loose','study sesh and laundry sometime tuesday morning',2],
  ['loose','pls add dentist thurs 2ish + pick up meds after + call mom that night',3],
  ['loose','Walk the dog after lunch tomorrow'],
  ['loose','Sunday early morning swim'],
  ['loose','tmrw aftnoon groceries pls'],
  ['loose','Next week: 3 gym evenings, 2 deep work mornings, 1:1 Wed',6],
  ['none','Add piano practice'],
  ['none','laundry Tuesday'],
  ['none','need a haircut'],
  ['past','1 hour review yesterday at 3pm'],
  ['past','add my birthday party June 2 1991 at noon'],
  ['duration','30 hour meeting'],
  ['duration','fit 28 hours of reading into tomorrow morning'],
  ['ambiguous','Which Alex can join dinner Friday at 7pm? Schedule with the right one.'],
  ['recurring','Schedule yoga Sundays at 8am for 4 weeks'],
  ['conflict','Standup tomorrow at 10:15am'],
]
const enterprise: Input[] = [
  ['explicit','Block QBR prep Wednesday 10am on the shared calendar'],
  ['explicit','Team retro next Friday 2pm for 45 min'],
  ['explicit','Budget review Monday 9am and ops review Monday 2pm',2],
  ['explicit','On Tuesday add QA 8am, release 10am, demo noon, retro 3pm',4],
  ['explicit','Friday holds at 8am, 10am, noon, 2pm, 4pm for onboarding',5],
  ['explicit','Monday add 15 min checkpoints at 8am, 9am, 10am, 11am, noon, 1pm, 2pm, 3pm, 4pm, 5pm',10],
  ['explicit','Hold audit Jan 6 2060 at 9am'],
  ['loose','Thursday morning roadmap sync'],
  ['loose','Budget after lunch Monday'],
  ['loose','tmrw 2ish sprint retro'],
  ['loose','Tuesday evening deploy and monitor after',2],
  ['loose','Wednesday afternoon prep, demo, debrief',3],
  ['none','set up a meeting with my team'],
  ['none','book the quarterly review'],
  ['none','shared calendar: add vendor training next Friday'],
  ['past','log the incident review last Monday 9am'],
  ['past','archive review Dec 1 1980 at 7pm'],
  ['duration','Schedule a 50 hour huddle tomorrow'],
  ['ambiguous','Invite Jordan to the 10am Monday check-in, unsure which Jordan'],
  ['ambiguous','Book the right sales team for Friday 2pm, east or west?'],
  ['recurring','Daily 9am sync next week Monday to Friday'],
  ['conflict','On the shared calendar add launch sync tomorrow 10:30am'],
]
function group(audience: 'individual' | 'enterprise', rows: Input[]) {
  return rows.map(([kind,message,count = 1], i) => {
    const asks = ['none','past','duration','ambiguous','conflict'].includes(kind)
    return {
      id: audience + '-' + (i+1), audience, kind, message, count,
      allowed_stages: kind === 'conflict' ? ['clarification','conflict'] : asks ? ['clarification'] : ['workflow','batch_proposal','confirmed','proposed'],
      must_name_conflict: kind === 'conflict',
      must_not_ask_for_time: kind === 'loose',
      must_ask_for_time: kind === 'none',
      max_clarifications: asks ? 1 : 0,
    }
  })
}
const days = ['Monday','Tuesday','Wednesday','Thursday','Friday']
individual.push(
  ['explicit', days.map(d => d + ' swim 7am, lab 10am, walk 4pm, reading 8pm').join('; ') + ' next week',20],
  ['loose','Next week fit four gym evenings, three two-hour writing mornings, two study afternoons, laundry Saturday, groceries twice, one family call, a haircut, two coffee chats and a Sunday review.',17],
  ['loose','Plan next week for me. I want to run each weekday morning and write each weekday evening. Squeeze in two lunches with friends, a haircut, a grocery run and a bike tune-up wherever possible.',15],
  ['recurring','Next week start weekly yoga Monday 8am and weekly piano Tuesday 6pm. Also add ' + days.map(d => d + ' walk 9am, lunch noon, study 3pm').join('; '),17],
)
enterprise.push(['explicit','Team week next week: ' + days.map(d => d + ' sync 9am, triage 11am, demos 2pm, retro 4pm').join('; '),20])
for (const count of [30, 50]) {
  individual.push(['explicit', 'Next week schedule ' + days.map(day =>
    day + ' ' + Array.from({ length: count / 5 }, (_, i) => `Session ${i + 1} at ${9 + i}:00 for 30 minutes`).join(', ')
  ).join('; '), count])
}
individual.push(
  ['range', 'Schedule my trip from Dec 21 2031 to Jan 20 2032 as a single all-day block'],
  ['loose', 'Next week fit four gym evenings, three writing mornings, two study afternoons, laundry, groceries twice, a family call, a haircut and two coffee chats.', 16],
)
export const scenarios = [...group('individual', individual), ...group('enterprise', enterprise)]
export type Scenario = typeof scenarios[number]
export function failures(s: Scenario, reply: Record<string, unknown>) {
  const errors: string[] = []
  const stage = String(reply.stage)
  if (!s.allowed_stages.includes(stage)) errors.push('stage')
  if (stage === 'workflow' && reply.status !== 'completed') errors.push('incomplete workflow')
  if (Number(stage === 'clarification') > s.max_clarifications) errors.push('clarification budget')
  const options = Array.isArray(reply.time_options) && reply.time_options.length > 0
  if (s.must_not_ask_for_time && (options || stage === 'clarification')) errors.push('asked for time')
  if (s.must_ask_for_time && (!options || stage !== 'clarification')) errors.push('missing time suggestion')
  if (s.must_name_conflict && !String(reply.assistant_message).toLowerCase().includes('design review')) errors.push('unnamed conflict')
  if (s.kind === 'past' && reply.code !== 'PAST_TIME_CONFIRMATION') errors.push('missing past confirmation')
  if (s.kind === 'range') {
    const events = Array.isArray(reply.steps) ? reply.steps.filter(step => step.action === 'create_event') : []
    const block = events[0]?.params
    if (events.length !== 1 || block?.date !== '2031-12-21' || block.end_date !== '2032-01-20' || block.all_day !== true) {
      errors.push('trip range')
    }
  }
  if (s.count > 1 && (!Array.isArray(reply.steps) || reply.steps.filter(step => step.action === 'create_event').length !== s.count)) errors.push('item count')
  return errors
}
export async function cleanup(ids: string[], remove: (id:string) => Promise<unknown>, remaining: () => Promise<string[]>) {
  for (const id of new Set(ids)) await remove(id).catch(() => undefined)
  return remaining()
}
