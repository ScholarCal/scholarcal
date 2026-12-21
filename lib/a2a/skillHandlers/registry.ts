import type { InboundSkillRequest } from '../skillContracts'
import type { SkillHandler } from './types'
import { ScheduleMeetingHandler } from './scheduleMeetingHandler'
import { ShareAvailabilityHandler } from './shareAvailabilityHandler'
import { RescheduleHandler } from './rescheduleHandler'
import { CancelHandler } from './cancelHandler'
import { DelegateTaskHandler } from './delegateTaskHandler'

const handlers: Record<InboundSkillRequest['skill'], SkillHandler<any>> = {
  schedule_meeting: new ScheduleMeetingHandler(),
  share_availability: new ShareAvailabilityHandler(),
  reschedule: new RescheduleHandler(),
  cancel: new CancelHandler(),
  delegate_task: new DelegateTaskHandler(),
}

export function getSkillHandler(skill: InboundSkillRequest['skill']): SkillHandler<any> {
  return handlers[skill]
}
