/**
 * AST-012: the reply normalizer the Ask ScholarCal route uses. This is the one
 * place that says which schema checks which action; the checker and the
 * normalizer themselves know nothing about scheduling.
 */
import type { ZodTypeAny } from 'zod'
import {
  answerIntentSchema,
  cancelScheduleIntentSchema,
  createScheduleIntentSchema,
  draftEmailIntentSchema,
  negotiateIntentSchema,
  sendEmailIntentSchema,
  studyBlocksIntentSchema,
  studyPlanIntentSchema,
  updateScheduleIntentSchema,
  webLookupIntentSchema,
  workflowIntentSchema,
} from '@/lib/scheduling/schema'
import { IntentFormChecker, defaultIntentFieldRules } from './intentForm'
import { EnforceIntentFormStep, ModelReplyNormalizer, replyReadingSteps } from './replyNormalizer'

/** Every action the system prompt offers that has fields, with the schema that checks it. */
export const SCHEDULE_INTENT_FORMS: Readonly<Record<string, ZodTypeAny>> = {
  create: createScheduleIntentSchema,
  update: updateScheduleIntentSchema,
  cancel: cancelScheduleIntentSchema,
  study_blocks: studyBlocksIntentSchema,
  study_plan: studyPlanIntentSchema,
  draft_email: draftEmailIntentSchema,
  send_email: sendEmailIntentSchema,
  workflow: workflowIntentSchema,
  negotiate_meeting: negotiateIntentSchema,
  web_lookup: webLookupIntentSchema,
  answer: answerIntentSchema,
}

/**
 * Actions the prompt offers that have no schema: a question back to the owner
 * (its time options are checked against the calendar where it is composed) and
 * a greeting.
 */
export const UNCHECKED_SCHEDULE_ACTIONS: readonly string[] = ['ask_clarification', 'greet']

export function createScheduleIntentFormChecker(): IntentFormChecker {
  return new IntentFormChecker(SCHEDULE_INTENT_FORMS, defaultIntentFieldRules(), UNCHECKED_SCHEDULE_ACTIONS)
}

/** The steps the Ask ScholarCal route uses, in order. */
export function createScheduleReplyNormalizer(): ModelReplyNormalizer {
  return new ModelReplyNormalizer([
    ...replyReadingSteps(),
    new EnforceIntentFormStep(createScheduleIntentFormChecker()),
  ])
}
