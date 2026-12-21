/**
 * Meeting request scorer — pure function, no DB/LLM.
 * Scores incoming meeting requests by analyzing sender, schedule density, and rules.
 */

export type MeetingRequest = {
  organizerEmail: string
  organizerName: string | null
  title: string
  proposedStart: string // ISO
  proposedEnd: string   // ISO
}

export type ScoringContext = {
  contactRelationship: 'known_frequent' | 'known' | 'unknown'
  existingEventCount: number    // how many events already on that day
  conflictCount: number         // direct overlaps
  totalMeetingMinutes: number   // meeting load on that day
  maxMeetingHours: number       // user preference
  ruleMatches: { action: 'block' | 'allow' | 'deprioritize'; reason: string }[]
}

export type MeetingScore = {
  priority: number                // 0.0 – 1.0
  recommendedAction: 'accept' | 'decline' | 'tentative' | 'needs_review'
  reasoning: string
  factors: {
    contactScore: number          // 0.0 – 1.0
    scheduleScore: number         // 0.0 – 1.0 (higher = more available)
    ruleScore: number             // 0.0 – 1.0
    conflictPenalty: number       // 0.0 – 1.0
  }
}

export function scoreMeetingRequest(
  request: MeetingRequest,
  context: ScoringContext
): MeetingScore {
  // Contact factor
  const contactScore =
    context.contactRelationship === 'known_frequent' ? 1.0 :
    context.contactRelationship === 'known' ? 0.6 :
    0.2

  // Schedule density factor (lower density = higher score)
  const meetingHours = context.totalMeetingMinutes / 60
  const loadRatio = meetingHours / context.maxMeetingHours
  const scheduleScore = Math.max(0, 1.0 - loadRatio)

  // Conflict penalty
  const conflictPenalty = context.conflictCount > 0 ? Math.min(1.0, context.conflictCount * 0.4) : 0

  // Rule factor
  let ruleScore = 0.5 // neutral
  for (const match of context.ruleMatches) {
    if (match.action === 'block') ruleScore = 0
    if (match.action === 'allow') ruleScore = 1.0
    if (match.action === 'deprioritize') ruleScore = 0.2
  }

  // Composite priority
  const priority = Math.max(0, Math.min(1,
    contactScore * 0.3 +
    scheduleScore * 0.25 +
    ruleScore * 0.25 +
    (1 - conflictPenalty) * 0.2
  ))

  // Determine recommended action
  let recommendedAction: MeetingScore['recommendedAction']
  let reasoning: string

  // Hard blocks from rules
  const hasBlockRule = context.ruleMatches.some(r => r.action === 'block')
  if (hasBlockRule) {
    recommendedAction = 'decline'
    reasoning = `Blocked by rule: ${context.ruleMatches.find(r => r.action === 'block')!.reason}`
  } else if (context.conflictCount > 0) {
    recommendedAction = 'needs_review'
    reasoning = `Conflicts with ${context.conflictCount} existing event${context.conflictCount > 1 ? 's' : ''}.`
  } else if (priority >= 0.7) {
    recommendedAction = 'accept'
    reasoning = contactScore >= 0.6
      ? `Known contact, schedule looks open.`
      : `Schedule is open for this time slot.`
  } else if (priority >= 0.45) {
    recommendedAction = 'tentative'
    reasoning = `Moderate priority — schedule is getting busy.`
  } else {
    recommendedAction = 'needs_review'
    reasoning = scheduleScore < 0.3
      ? `Day is heavily booked (${meetingHours.toFixed(1)}h of meetings).`
      : `Low priority from unknown sender.`
  }

  return {
    priority: Math.round(priority * 100) / 100,
    recommendedAction,
    reasoning,
    factors: {
      contactScore,
      scheduleScore: Math.round(scheduleScore * 100) / 100,
      ruleScore,
      conflictPenalty,
    },
  }
}

/** Thin instance wrapper so NegotiationEngine can hold `this.scorer` as a
 *  uniform collaborator alongside AlternativeTimeFinder, AgentIdentityService,
 *  and AgentMessenger, with a DI seam for a future alternate scorer. */
export class MeetingScorer {
  score(request: MeetingRequest, context: ScoringContext): MeetingScore {
    return scoreMeetingRequest(request, context)
  }
}
