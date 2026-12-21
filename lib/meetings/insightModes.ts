export const insightModes = ['meeting', 'business', 'lecture', 'event'] as const
export type InsightMode = typeof insightModes[number]

export function isInsightMode(value: unknown): value is InsightMode {
  return insightModes.some(mode => mode === value)
}

/**
 * Meeting (the default every existing client sends) and Lecture keep the
 * original admin-question filter, prompt line and banned patterns alike. Only
 * the new Business and Event modes drop it, pending the owner's decision.
 */
export function filtersAdminQuestions(mode: InsightMode): boolean {
  return mode === 'meeting' || mode === 'lecture'
}

export const insightFocus: Record<InsightMode, string> = {
  meeting: 'Identify decisions, blockers, open questions and next steps. Include an owner or deadline only if stated.',
  business: 'Prioritize commercial objectives, customer needs, costs, trade-offs, risks and commitments. Preserve quoted metrics and identify unresolved business decisions.',
  lecture: 'Prioritize concepts, definitions and worked examples. Pose transcript-grounded study questions and capture assigned coursework. Avoid administrative questions about grades or registrar policy.',
  event: 'Prioritize agenda changes, timing, locations, speakers, logistics and attendee instructions. Surface unresolved coordination questions.',
}
