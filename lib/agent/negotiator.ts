import { bookingWindow, exactCandidates } from '@/lib/scheduling/bookingWindow'
/**
 * Agent negotiator — core intelligence for agent-to-agent meeting negotiation.
 *
 * Flow:
 * 1. User A: "Schedule a meeting with Bob next week"
 * 2. Resolve Bob → contact → email → agent_profiles
 * 3. If on platform: send meeting_proposal → auto-process or surface to user
 * 4. If off platform: fallback to email with suggested times
 * 5. Counter-proposal loop (max 3 rounds) → agreement → create events
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  MeetingProposalPayload,
  AcceptPayload,
  CounterProposalPayload,
  DeclinePayload,
} from './protocol'
import { AgentIdentityService, getOrCreateAgentProfile, resolveAgentByEmail, type AgentProfile } from './identity'
import { AgentMessenger, sendAgentMessage, markMessageProcessed, getConversationMessages, type AgentMessage } from './messenger'
import { AlternativeTimeFinder, findAlternativeTimes, type FinderPreferences, type TimeSlot } from '@/lib/gatekeeper/alternativeFinder'
import { MeetingScorer, scoreMeetingRequest, type MeetingRequest, type MeetingScore, type ScoringContext } from '@/lib/gatekeeper/scorer'
import { SlotEvaluator } from './slotEvaluator'
import { agentAlternatives } from '@/lib/scheduling/agentSolver'
import { rankProposalSlots } from './proposalRanking'
import { fetchAuthUserEmail } from '@/lib/auth/authUserLookup'
import { selectNegotiationPolicy, type NegotiationTrustLevel } from './negotiationPolicy'
import { RuleBasedRanker } from './rankers/ruleBasedRanker'
import { AvailabilityProfile, LocalEventsSource, buildAvailabilityProfile } from './availabilityProfile'
import { loadSchedulingPreferences } from '@/lib/scheduling/schedulingPreferences'
import { AgentMailSignature } from '@/lib/mail/AgentMailSignature'
import {
  createProviderReplicas,
  resolveCalendarDestinations,
} from '@/lib/scheduling/providerDestinations'
import type { ConferencingResult } from '@/lib/integrations/types'
import { defaultScheduleForNewEvent, enqueueNewEventReminders } from '@/lib/notifications/newEventReminders'
import { heldEmailDesk } from '@/lib/mail/heldEmails'
import { currentAgentFeature } from '@/lib/integrations/googleMcp/origin'

// ── Types ──────────────────────────────────────────────────────────────

export type NegotiationRequest = {
  title: string
  durationMinutes: number
  exactTime?: string // owner-local HH:MM on the first preferred date
  preferredDates?: string[]
  preferredTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night' | 'any'
  location?: string
  conferencing?: 'meet' | 'zoom' | 'teams'
  urgency?: 'low' | 'normal' | 'high'
  message?: string
}

export type PendingEmailProposal = {
  targetEmail: string
  subject: string
  body: string
  freeSlotCount: number
}

export type NegotiationResult = {
  conversationId: string
  status: 'proposal_sent' | 'auto_accepted' | 'email_fallback' | 'email_fallback_pending' | 'error'
  negotiationId?: string
  message: string
  pendingEmail?: PendingEmailProposal
}

export interface NegotiationIdentity {
  getOrCreateProfile(userId: string): Promise<AgentProfile>
  resolveByEmail(email: string): Promise<AgentProfile | null>
}

export interface NegotiationMessenger {
  send: AgentMessenger['send']
  markProcessed(messageId: string): Promise<void>
  getConversation(conversationId: string): Promise<AgentMessage[]>
}

export interface NegotiationAlternativeFinder {
  find(
    events: Array<{ start_time: string; end_time: string }>,
    durationMinutes: number,
    searchWindow: { start: string; end: string },
    preferences?: FinderPreferences,
  ): TimeSlot[]
}

export interface NegotiationScorer {
  score(request: MeetingRequest, context: ScoringContext): MeetingScore
}

export type NegotiationDependencies = {
  identity: NegotiationIdentity
  messenger: NegotiationMessenger
  alternativeFinder: NegotiationAlternativeFinder
  scorer: NegotiationScorer
}

function functionalDependencies(supabase: SupabaseClient): NegotiationDependencies {
  return {
    identity: {
      getOrCreateProfile: (userId) => getOrCreateAgentProfile(supabase, userId),
      resolveByEmail: (email) => resolveAgentByEmail(supabase, email),
    },
    messenger: {
      send: (from, to, conversation, type, payload, options) =>
        sendAgentMessage(supabase, from, to, conversation, type, payload, options),
      markProcessed: (messageId) => markMessageProcessed(supabase, messageId),
      getConversation: (conversationId) => getConversationMessages(supabase, conversationId),
    },
    alternativeFinder: {
      find: (events, duration, window, preferences) =>
        findAlternativeTimes(events, duration, window, preferences),
    },
    scorer: { score: scoreMeetingRequest },
  }
}

/** Holds an off-platform proposal for the owner's Send click. */
export async function sendNegotiationProposalEmail(
  supabase: SupabaseClient,
  userId: string,
  proposal: PendingEmailProposal,
): Promise<{ sent: false; held?: boolean }> {
  try {
    const { getGoogleConnection } = await import('@/lib/integrations/google')
    const { getMicrosoftConnection } = await import('@/lib/integrations/microsoft')
    const provider = await getGoogleConnection(supabase, userId) ? 'google'
      : await getMicrosoftConnection(supabase, userId) ? 'microsoft' : null
    if (!provider) return { sent: false }
    await heldEmailDesk().hold(userId, currentAgentFeature() ?? 'agent_negotiation', {
      provider,
      to: [proposal.targetEmail],
      subject: proposal.subject,
      body: proposal.body,
      context: { kind: 'negotiation_proposal', free_slot_count: proposal.freeSlotCount },
    })
    return { sent: false, held: true }
  } catch (error) {
    console.error('Failed to hold negotiation email:', error)
    return { sent: false }
  }
}

export type ProcessResult = {
  action: 'auto_accepted' | 'counter_proposed' | 'awaiting_user' | 'declined' | 'error'
  response?: string
  eventIds?: string[]
}

type NegotiatedEvent = {
  id: string
  title: string
  description: string | null
  location: string | null
  start_time: string
  end_time: string
  status: string
  all_day: boolean
  recurrence_rule: string | null
  version: number
}

export function getFinderPreferences(preferredTimeOfDay?: NegotiationRequest['preferredTimeOfDay']) {
  switch (preferredTimeOfDay) {
    case 'morning':
      return { workingHoursStart: 9, workingHoursEnd: 12 }
    case 'afternoon':
      return { workingHoursStart: 12, workingHoursEnd: 17 }
    case 'night':
      return { workingHoursStart: 21, workingHoursEnd: 27, excludeWeekends: false }
    case 'evening':
      return { workingHoursStart: 17, workingHoursEnd: 21, excludeWeekends: false }
    default:
      return {}
  }
}

// ── Initiate ───────────────────────────────────────────────────────────

export async function initiateMeetingNegotiation(
  supabase: SupabaseClient,
  userId: string,
  targetEmail: string,
  request: NegotiationRequest,
  options?: { requireEmailConfirmation?: boolean },
  dependencies?: NegotiationDependencies,
): Promise<NegotiationResult> {
  const conversationId = crypto.randomUUID()
  const collaborators = dependencies ?? functionalDependencies(supabase)

  try {
    // 1. Get initiator's agent profile
    const initiator = await collaborators.identity.getOrCreateProfile(userId)

    // 2. Resolve target
    let responder = await collaborators.identity.resolveByEmail(targetEmail)



    // 3. Find initiator's free slots
    const settings = await supabase.from('user_settings').select('timezone').eq('user_id', userId).maybeSingle()
    if (settings.error) throw settings.error
    const timezone = settings.data?.timezone?.trim() || 'UTC'
    const night = request.preferredTimeOfDay === 'night'
    const now = Date.now()
    const { start: searchStart, end, exactStart } = bookingWindow(request.preferredDates ?? [], timezone, request.exactTime, now, night)
    const searchEnd = exactStart ? new Date(Date.parse(end) + request.durationMinutes * 60000).toISOString() : end
    const { data: rows, error: busyError } = await supabase
      .from('user_events')
      .select('start_time, end_time, status')
      .eq('user_id', userId)
      .gt('end_time', searchStart)
      .lt('start_time', searchEnd)
    if (busyError) throw busyError
    const events = (rows ?? []).filter((row: { status: string }) => row.status !== 'agent_job')

    const candidateSlots = exactStart
      ? exactCandidates(exactStart, timezone, request.durationMinutes, events ?? [], now, night)
      : agentAlternatives(
        collaborators.alternativeFinder, events ?? [], request.durationMinutes,
        { start: searchStart, end: searchEnd },
        { timezone, maxResults: 5, ...getFinderPreferences(request.preferredTimeOfDay) },
      )
    const notice = exactStart && candidateSlots.length && candidateSlots[0].start !== exactStart
      ? `Your requested time was busy. I offered nearby times in ${timezone}. ` : ''

    // Order what the finder produced before it is offered to anyone. The
    // finder searches on a coarse view; this applies the owner's hours,
    // buffer, and daily load, and puts the best time first. It never fails the
    // negotiation — a bad order still proposes, a thrown ranker would not.
    //
    // The model ranker is opt-in. `enableModel` was simply never passed here,
    // and it defaults to false, so `LlmSlotRanker` had never been constructed
    // in production — the whole reasoner path was unreachable. Reading it from
    // the environment keeps today's behaviour (rules only) as the default and
    // makes turning it on a deliberate, reversible act; a model ranking costs a
    // network hop on every negotiation, so it should not switch itself on
    // merely because a key happens to be present.
    const { slots: freeSlots } = exactStart ? { slots: candidateSlots } : await rankProposalSlots({
      db: supabase,
      userId,
      enableModel: process.env.AGENT_RANKER_ENABLED === '1',
      candidates: candidateSlots,
      window: { start: searchStart, end: searchEnd },
      intent: {
        title: request.title,
        durationMinutes: request.durationMinutes,
        ...(request.urgency ? { urgency: request.urgency } : {}),
        ...(request.preferredTimeOfDay ? { preferredTimeOfDay: request.preferredTimeOfDay } : {}),
        ...(request.message ? { note: request.message } : {}),
      },
    })

    if (freeSlots.length === 0) {
      return {
        conversationId,
        status: 'error',
        message: 'No available time slots found in the requested date range.',
      }
    }

    // Prefer the contact's explicitly paired A2A agent. Discovery and send
    // failures are audited, then continue through the established email path.
    try {
      const [{ findA2APairForContact, startOutboundA2ANegotiation }, { createAdminClient }] = await Promise.all([
        import('@/lib/a2a/outbound'),
        import('@/lib/supabase/admin'),
      ])
      const pairedContact = await findA2APairForContact(supabase, userId, targetEmail)
      if (!pairedContact) throw new Error('NO_PAIRED_A2A_CONTACT')
      const serviceDb = createAdminClient()
      const { data: owner } = await serviceDb.auth.admin.getUserById(userId)
      const outbound = await startOutboundA2ANegotiation({
        db: supabase,
        serviceDb,
        userId,
        senderContactEmail: owner.user?.email,
        targetEmail,
        request,
        proposedTimes: freeSlots,
        timezone,
        timeframeStart: searchStart,
        timeframeEnd: searchEnd,
      })
      if (outbound) {
        return {
          conversationId: outbound.task.contextId,
          status: 'proposal_sent',
          negotiationId: outbound.negotiationId,
          message: `${notice}Meeting proposal sent to ${targetEmail}'s paired agent.`,
        }
      }
      throw new Error('Paired A2A contact became unavailable')
    } catch (a2aError) {
      if (a2aError && typeof a2aError === 'object' && 'message' in a2aError && a2aError.message === 'NO_PAIRED_A2A_CONTACT') {
        // No A2A route exists for this contact; continue with existing routing.
      } else {
      await supabase.from('audit_events').insert({
        user_id: userId,
        entity_type: 'agent.a2a',
        entity_id: conversationId,
        event_type: 'OUTBOUND_FALLBACK',
        actor_type: 'agent',
        actor_id: initiator.id,
        payload: { target_email: targetEmail, error: a2aError instanceof Error ? a2aError.message : String(a2aError) },
      }).then(() => {}, () => {})
      responder = null
      }
    }

    if (!responder) {
      // Off-platform fallback: Write to the new agent_booking_negotiations schema and send an email
      const { data: bookingNeg } = await supabase
        .from('agent_booking_negotiations')
        .insert({
          owner_user_id: userId,
          host_agent_id: initiator.id,
          guest_agent_id: targetEmail,
          guest_endpoint: `mailto:${targetEmail}`,
          title: request.title,
          duration_minutes: request.durationMinutes,
          timeframe_start: searchStart,
          timeframe_end: searchEnd,
          timezone,
          status: 'proposed',
          idempotency_key: `email-${crypto.randomUUID()}`
        })
        .select('id')
        .single()

      // Generate email body
      const slotsText = freeSlots.map((s) => `- ${new Date(s.start).toLocaleString('en-US', { timeZone: timezone })} to ${new Date(s.end).toLocaleTimeString('en-US', { timeZone: timezone })} ${timezone}`).join('\n')
      // The attribution is not rebuilt here: this site used to form the
      // possessive itself and disagreed with the canonical rule for a name
      // ending in "s".
      const emailBody = new AgentMailSignature(initiator.displayName).sign(
        `Hello,\n\nWe'd like to schedule a ${request.durationMinutes}-minute meeting titled "${request.title}".\n\nWould any of these times work for you?\n${slotsText}\n\nIf not, please reply with some alternative times that work for you.\n\nBest,\n${initiator.displayName}`,
      )
      const pendingEmail: PendingEmailProposal = {
        targetEmail,
        subject: `Meeting Proposal: ${request.title}`,
        body: emailBody,
        freeSlotCount: freeSlots.length,
      }

      // Callers that infer this intent automatically from freeform chat (as
      // opposed to an explicit "propose a meeting with X" form/action) must
      // gate the actual send behind a confirmation turn — see route.ts's
      // 'confirm_negotiation_email' clarification contract. Explicit callers
      // (dashboard delegate flow, /api/agent/negotiate, workflow steps) keep
      // sending immediately, since the user's action there already was the
      // confirmation.
      if (options?.requireEmailConfirmation) {
        return {
          conversationId,
          status: 'email_fallback_pending',
          negotiationId: bookingNeg?.id,
          message: `${targetEmail} isn't on ScholarCal yet, but I can email them proposing ${freeSlots.length} suggested times for "${request.title}".`,
          pendingEmail,
        }
      }

      const { held: emailHeld } = await sendNegotiationProposalEmail(supabase, userId, pendingEmail)

      return {
        conversationId,
        status: 'email_fallback',
        negotiationId: bookingNeg?.id,
        message: emailHeld
          ? `I wrote ${targetEmail} an email proposing ${freeSlots.length} times. It's waiting for you to press Send in ScholarCal.`
          : `${targetEmail} is not on the platform yet, and no connected Google/Microsoft account was available to email them. Connect one in Settings → Integrations, then try again.`,
      }
    }

    // 4. Create negotiation record
    const { data: negotiation, error: negError } = await supabase
      .from('agent_negotiations')
      .insert({
        conversation_id: conversationId,
        initiator_agent_id: initiator.id,
        responder_agent_id: responder.id,
        status: 'open',
        subject: request.title,
        round_count: 0,
        max_rounds: 3,
      })
      .select('id')
      .single()

    if (negError) throw negError

    // 5. Send meeting proposal
    const payload: MeetingProposalPayload = {
      title: request.title,
      durationMinutes: request.durationMinutes,
      proposedTimes: freeSlots,
      location: request.location,
      conferencing: request.conferencing,
      preferredTimeOfDay: request.preferredTimeOfDay,
      urgency: request.urgency ?? 'normal',
      message: request.message,
    }

    await collaborators.messenger.send(
      initiator.id,
      responder.id,
      conversationId,
      'meeting_proposal',
      payload,
      { expiresInHours: 72, requiresConfirmation: true }
    )

    return {
      conversationId,
      status: 'proposal_sent',
      negotiationId: negotiation.id,
      message: `${notice}Meeting proposal sent to ${responder.displayName}. Waiting for response.`,
    }

  } catch (err) {
    return {
      conversationId,
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
    }
  }
}

// ── Process incoming ───────────────────────────────────────────────────

export async function processIncomingMessage(
  supabase: SupabaseClient,
  agentId: string,
  messageId: string,
  dependencies?: NegotiationDependencies,
): Promise<ProcessResult> {
  const collaborators = dependencies ?? functionalDependencies(supabase)
  try {
    // Load message
    const { data: msgRow, error: msgError } = await supabase
      .from('agent_messages')
      .select('*')
      .eq('id', messageId)
      .single()

    if (msgError || !msgRow) {
      return { action: 'error', response: 'Message not found' }
    }

    // Load negotiation
    const { data: negotiation } = await supabase
      .from('agent_negotiations')
      .select('*')
      .eq('conversation_id', msgRow.conversation_id)
      .single()

    if (!negotiation) {
      return { action: 'error', response: 'Negotiation not found' }
    }

    // Get responder's agent profile
    const { data: agentProfile } = await supabase
      .from('agent_profiles')
      .select('*')
      .eq('id', agentId)
      .single()

    if (!agentProfile) {
      return { action: 'error', response: 'Agent profile not found' }
    }

    const threshold = agentProfile.auto_accept_threshold ?? 0.8

    switch (msgRow.message_type) {
      case 'meeting_proposal':
        return await handleProposal(supabase, agentId, agentProfile.user_id, msgRow, negotiation, threshold, collaborators)

      case 'counter_proposal':
        return await handleCounterProposal(supabase, agentId, agentProfile.user_id, msgRow, negotiation, threshold, collaborators)

      case 'accept':
        return await handleAccept(supabase, agentId, agentProfile.user_id, msgRow, negotiation, collaborators)

      case 'decline':
        await supabase
          .from('agent_negotiations')
          .update({ status: 'declined', updated_at: new Date().toISOString() })
          .eq('id', negotiation.id)
        await collaborators.messenger.markProcessed(messageId)
        return { action: 'declined', response: (msgRow.payload as DeclinePayload)?.reason ?? 'Declined' }

      case 'cancel':
        await supabase
          .from('agent_negotiations')
          .update({ status: 'cancelled', updated_at: new Date().toISOString() })
          .eq('id', negotiation.id)
        await collaborators.messenger.markProcessed(messageId)
        return { action: 'declined', response: 'Meeting cancelled by organizer' }

      default:
        await collaborators.messenger.markProcessed(messageId)
        return { action: 'error', response: `Unknown message type: ${msgRow.message_type}` }
    }

  } catch (err) {
    return { action: 'error', response: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * The span a proposal actually concerns, padded a week on each side so the
 * counter-proposal search has somewhere to look. Falls back to a bounded
 * window around now when the peer sent no times at all.
 */
function boundingWindow(slots: Array<{ start: string; end: string }>): { start: string; end: string } {
  const WEEK_MS = 7 * 86_400_000
  const times = slots
    .flatMap((slot) => [Date.parse(slot.start), Date.parse(slot.end)])
    .filter((value) => Number.isFinite(value))
  if (times.length === 0) {
    return {
      start: new Date(Date.now() - WEEK_MS).toISOString(),
      end: new Date(Date.now() + WEEK_MS).toISOString(),
    }
  }
  return {
    start: new Date(Math.min(...times) - WEEK_MS).toISOString(),
    end: new Date(Math.max(...times) + WEEK_MS).toISOString(),
  }
}

/**
 * A responder-side ranker that also exposes the profile it was built from,
 * so the policy layer can read the owner's shape without a second query.
 */
type ResponderRanker = RuleBasedRanker & { profileRef: AvailabilityProfile }

async function buildResponderRanker(
  supabase: SupabaseClient,
  userId: string,
  window: { start: string; end: string },
  fallbackEvents: Array<{ start_time: string; end_time: string }>,
): Promise<ResponderRanker> {
  try {
    const [preferences, settings] = await Promise.all([
      loadSchedulingPreferences(supabase, userId),
      (supabase as any).from('user_settings').select('timezone').eq('user_id', userId).maybeSingle(),
    ])
    const timezone = typeof settings?.data?.timezone === 'string' && settings.data.timezone.trim()
      ? settings.data.timezone.trim()
      : 'UTC'
    const profile = await buildAvailabilityProfile({
      source: new LocalEventsSource(supabase as any, userId),
      window,
      timezone,
      preferences,
    })
    const ranker = new RuleBasedRanker(profile) as ResponderRanker
    ranker.profileRef = profile
    return ranker
  } catch {
    // Degrade to the events the caller already fetched rather than refusing to
    // evaluate the proposal at all.
    const profile = new AvailabilityProfile({
      timezone: 'UTC',
      window,
      busy: fallbackEvents
        .filter((event) => event.start_time && event.end_time)
        .map((event) => ({
          start: new Date(event.start_time).toISOString(),
          end: new Date(event.end_time).toISOString(),
        })),
    })
    const ranker = new RuleBasedRanker(profile) as ResponderRanker
    ranker.profileRef = profile
    return ranker
  }
}

/**
 * How much authority this agent has over this proposal.
 *
 * A cleared threshold means the owner has trusted this agent to book without
 * asking — but AutoAcceptPolicy still applies its own caps. Below the
 * threshold with a workable time, the owner decides. With nothing workable,
 * countering is the only useful move.
 */
function selectResponderPolicy(
  evaluator: RuleBasedRanker,
  proposedTimes: Array<{ start: string; end: string }>,
  bestScore: number,
  threshold: number,
): ReturnType<typeof selectNegotiationPolicy> {
  const hasLegalSlot = evaluator.legalSlots(proposedTimes).length > 0
  if (!hasLegalSlot) return selectNegotiationPolicy('confirm')
  const trust: NegotiationTrustLevel = bestScore >= threshold ? 'auto' : 'irreversible'
  return selectNegotiationPolicy(trust)
}

async function handleProposal(
  supabase: SupabaseClient,
  agentId: string,
  userId: string,
  msg: Record<string, unknown>,
  negotiation: Record<string, unknown>,
  threshold: number,
  collaborators: NegotiationDependencies,
): Promise<ProcessResult> {
  const payload = msg.payload as MeetingProposalPayload
  const proposedTimes = payload.proposedTimes ?? []

  // Check responder's availability for each proposed slot.
  //
  // Bounded to the proposal's own span plus a week either side. This query
  // previously had no time filter at all and pulled the user's entire event
  // history on every incoming proposal — the counter-proposal search below
  // needs surrounding context, not everything the user has ever scheduled.
  const proposalWindow = boundingWindow(proposedTimes)
  const { data: rows } = await supabase
    .from('user_events')
    .select('id, title, start_time, end_time, status')
    .eq('user_id', userId)
    .lt('start_time', proposalWindow.end)
    .gt('end_time', proposalWindow.start)
  const events = (rows ?? []).filter((row: { status: string }) => row.status !== 'agent_job')

  // Check contacts for sender relationship
  const { data: senderProfile } = await supabase
    .from('agent_profiles')
    .select('user_id')
    .eq('id', msg.from_agent_id as string)
    .single()

  let contactRelationship: 'known_frequent' | 'known' | 'unknown' = 'unknown'
  if (senderProfile) {
    // Was `.from('auth.users')`, which PostgREST never exposes - it failed on
    // every call, and because .from() returns an error object rather than
    // throwing, the catch below never fired and the failure was indistinguishable
    // from "no such user". Every known contact scored as a stranger, so trusted
    // senders got countered or declined.
    const senderEmail = await fetchAuthUserEmail(supabase, senderProfile.user_id)

    if (senderEmail) {
      const { data: contact } = await supabase
        .from('contacts')
        .select('id')
        .eq('user_id', userId)
        .eq('email', senderEmail)
        .single()

      contactRelationship = contact ? 'known' : 'unknown'
    }
  }

  // Privacy-preserving evaluation: build an encapsulated evaluator that keeps
  // only opaque busy windows (no titles/details) and ranks the initiator's
  // proposed times. The responder's raw calendar never leaves this boundary —
  // only accept/counter/decline is ever sent back to the initiator's agent.
  // Preference-aware evaluation. RuleBasedRanker is-a SlotEvaluator, so the
  // privacy boundary is unchanged; what it adds is the owner's working hours,
  // buffer, and daily cap, which a bare conflict check cannot see. Falls back
  // to the plain evaluator if settings are unreadable — an incoming proposal
  // must still get an answer.
  const evaluator = await buildResponderRanker(supabase, userId, proposalWindow, events ?? [])
  const ranked = evaluator.rank(proposedTimes)

  // Blend the local availability score with the request's contact/priority
  // signal so a trusted sender's conflict-free slot clears the threshold.
  let bestSlot: { start: string; end: string } | null = null
  let bestScore = 0
  for (const ranking of ranked) {
    if (ranking.hasConflict) continue
    const requestScore = collaborators.scorer.score({
      organizerEmail: '',
      organizerName: null,
      title: payload.title,
      proposedStart: ranking.slot.start,
      proposedEnd: ranking.slot.end,
    }, {
      contactRelationship,
      existingEventCount: 0,
      conflictCount: 0,
      totalMeetingMinutes: 0,
      maxMeetingHours: 6,
      ruleMatches: [],
    })
    const combined = (ranking.score + requestScore.priority) / 2
    if (combined > bestScore) {
      bestScore = combined
      bestSlot = ranking.slot
    }
  }

  // Decision.
  //
  // The threshold still decides how much authority this agent has, but it no
  // longer decides the outcome by itself. A policy object does, so the caps
  // that make unattended booking tolerable — duration, soft-limit violations —
  // live in one tested place instead of inline here. See negotiationPolicy.ts.
  const policy = selectResponderPolicy(evaluator, proposedTimes, bestScore, threshold)
  const decision = policy.decide({
    ranked: evaluator.rankWithReasons(proposedTimes).map((entry) => ({ ...entry, decidedBy: 'rules' as const })),
    intent: { title: payload.title, durationMinutes: payload.durationMinutes },
    profile: evaluator.profileRef,
  })

  if (decision.action === 'accept' && decision.slot) {
    bestSlot = decision.slot
  } else if (bestSlot && decision.action !== 'accept') {
    // The policy declined to commit to a legal slot (too long, or it breaks a
    // soft limit). Keep it as the lead suggestion, but stop it auto-booking.
    bestScore = 0
  }

  if (bestSlot && decision.action === 'accept') {
    // Auto-accept
    const eventIds = await createEventsForBothParties(
      supabase,
      userId,
      negotiation.initiator_agent_id as string,
      msg.conversation_id as string,
      payload.title,
      bestSlot.start,
      bestSlot.end
    )

    // Send accept message
    const acceptPayload: AcceptPayload = {
      acceptedTime: bestSlot,
      eventId: eventIds[0],
      message: 'Automatically accepted — time works perfectly.',
      conferencing: payload.conferencing,
    }

    await collaborators.messenger.send(
      agentId,
      msg.from_agent_id as string,
      msg.conversation_id as string,
      'accept',
      acceptPayload
    )

    await supabase
      .from('agent_negotiations')
      .update({
        status: 'agreed',
        agreed_time_start: bestSlot.start,
        agreed_time_end: bestSlot.end,
        resulting_event_ids: eventIds,
        updated_at: new Date().toISOString(),
      })
      .eq('id', (negotiation as Record<string, unknown>).id)

    await collaborators.messenger.markProcessed(msg.id as string)

    return { action: 'auto_accepted', eventIds, response: `Auto-accepted: ${payload.title}` }
  }

  if (!bestSlot) {
    // All slots conflict — send counter-proposal
    const altSlots = agentAlternatives(
      collaborators.alternativeFinder,
      events ?? [],
      payload.durationMinutes,
      {
        start: proposedTimes[0]?.start ?? new Date().toISOString(),
        end: proposedTimes[proposedTimes.length - 1]?.end ?? new Date(Date.now() + 7 * 86400000).toISOString(),
      },
      { maxResults: 5 }
    )

    if (altSlots.length > 0) {
      const counterPayload: CounterProposalPayload = {
        reason: 'All proposed times conflict with existing events.',
        alternativeTimes: altSlots,
        title: payload.title,
        conferencing: payload.conferencing,
      }

      await collaborators.messenger.send(
        agentId,
        msg.from_agent_id as string,
        msg.conversation_id as string,
        'counter_proposal',
        counterPayload
      )

      await supabase
        .from('agent_negotiations')
        .update({
          round_count: ((negotiation as Record<string, unknown>).round_count as number ?? 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', (negotiation as Record<string, unknown>).id)

      await collaborators.messenger.markProcessed(msg.id as string)

      return { action: 'counter_proposed', response: 'Sent counter-proposal with alternative times.' }
    }
  }

  // Score below threshold — surface to user
  await supabase
    .from('agent_messages')
    .update({ requires_user_confirmation: true })
    .eq('id', msg.id as string)

  await collaborators.messenger.markProcessed(msg.id as string)

  return { action: 'awaiting_user', response: 'Proposal needs your review.' }
}

async function handleCounterProposal(
  supabase: SupabaseClient,
  agentId: string,
  userId: string,
  msg: Record<string, unknown>,
  negotiation: Record<string, unknown>,
  threshold: number,
  collaborators: NegotiationDependencies,
): Promise<ProcessResult> {
  const payload = msg.payload as CounterProposalPayload
  const roundCount = (negotiation.round_count as number ?? 0)
  const maxRounds = (negotiation.max_rounds as number ?? 3)

  if (roundCount >= maxRounds) {
    // Max rounds exceeded — surface to user
    await supabase
      .from('agent_messages')
      .update({ requires_user_confirmation: true })
      .eq('id', msg.id as string)
    await collaborators.messenger.markProcessed(msg.id as string)
    return { action: 'awaiting_user', response: 'Max negotiation rounds reached. Please decide manually.' }
  }

  // Check alternative times against our calendar
  // Only events that can touch one of the offered slots matter. This used to
  // read the user's whole history and re-parse every row for every slot.
  const alternativeTimes = payload.alternativeTimes ?? []
  const slotTimes = alternativeTimes
    .flatMap((slot) => [Date.parse(slot.start), Date.parse(slot.end)])
    .filter((value) => Number.isFinite(value))
  let eventsQuery = supabase
    .from('user_events')
    .select('start_time, end_time, status')
    .eq('user_id', userId)
  if (slotTimes.length > 0) {
    eventsQuery = eventsQuery
      .lt('start_time', new Date(Math.max(...slotTimes)).toISOString())
      .gt('end_time', new Date(Math.min(...slotTimes)).toISOString())
  }
  const { data: events } = await eventsQuery
  const busy = (events ?? []).filter((row: { status: string }) => row.status !== 'agent_job').map((e) => ({
    start: new Date(e.start_time).getTime(),
    end: new Date(e.end_time).getTime(),
  }))

  for (const slot of alternativeTimes) {
    const slotStart = new Date(slot.start).getTime()
    const slotEnd = new Date(slot.end).getTime()
    const hasConflict = busy.some((e) => e.start < slotEnd && e.end > slotStart)

    if (!hasConflict) {
      // Accept this slot
      const title = negotiation.subject as string ?? 'Meeting'
      const eventIds = await createEventsForBothParties(
        supabase,
        userId,
        msg.from_agent_id as string,
        msg.conversation_id as string,
        title,
        slot.start,
        slot.end
      )

      const acceptPayload: AcceptPayload = {
        acceptedTime: slot,
        eventId: eventIds[0],
        conferencing: payload.conferencing,
      }

      await collaborators.messenger.send(
        agentId,
        msg.from_agent_id as string,
        msg.conversation_id as string,
        'accept',
        acceptPayload
      )

      await supabase
        .from('agent_negotiations')
        .update({
          status: 'agreed',
          agreed_time_start: slot.start,
          agreed_time_end: slot.end,
          resulting_event_ids: eventIds,
          updated_at: new Date().toISOString(),
        })
        .eq('id', (negotiation as Record<string, unknown>).id)

      await collaborators.messenger.markProcessed(msg.id as string)

      return { action: 'auto_accepted', eventIds }
    }
  }

  // No conflict-free slot — surface to user
  await supabase
    .from('agent_messages')
    .update({ requires_user_confirmation: true })
    .eq('id', msg.id as string)
  await collaborators.messenger.markProcessed(msg.id as string)

  return { action: 'awaiting_user', response: 'Counter-proposal times also conflict. Please decide manually.' }
}

async function handleAccept(
  supabase: SupabaseClient,
  agentId: string,
  userId: string,
  msg: Record<string, unknown>,
  negotiation: Record<string, unknown>,
  collaborators: NegotiationDependencies,
): Promise<ProcessResult> {
  const payload = msg.payload as AcceptPayload
  const title = negotiation.subject as string ?? 'Meeting'
  const conversationId = msg.conversation_id as string
  const existingEventIds = normalizeEventIds(negotiation.resulting_event_ids)
  const event = await createOrFindNegotiatedEvent(
    supabase,
    userId,
    conversationId,
    title,
    payload.acceptedTime.start,
    payload.acceptedTime.end,
    existingEventIds,
  )
  const eventIds = Array.from(new Set([
    ...existingEventIds,
    event.id,
  ]))

  const requestedConferencing = await resolveAcceptedConferencing(
    supabase,
    conversationId,
    payload.conferencing,
    collaborators.messenger,
  )
  const conferencing = requestedConferencing
    ? await attachNegotiatedConferencing(supabase, userId, conversationId, event, requestedConferencing)
    : null

  const conferenceCopied = conferencing?.conferenceLink
    ? await copyConferenceToNegotiatedEvents(eventIds, conferencing)
    : false

  await supabase
    .from('agent_negotiations')
    .update({
      status: 'agreed',
      agreed_time_start: payload.acceptedTime.start,
      agreed_time_end: payload.acceptedTime.end,
      resulting_event_ids: eventIds,
      updated_at: new Date().toISOString(),
    })
    .eq('id', (negotiation as Record<string, unknown>).id)

  await collaborators.messenger.markProcessed(msg.id as string)

  return {
    action: 'auto_accepted',
    eventIds,
    response: negotiatedConferenceMessage(
      title,
      requestedConferencing,
      conferencing,
      eventIds.length,
      conferenceCopied,
    ),
  }
}

// ── User decision ──────────────────────────────────────────────────────

export async function handleUserDecision(
  supabase: SupabaseClient,
  userId: string,
  messageId: string,
  decision: 'accept' | 'decline' | 'counter',
  counterTimes?: { start: string; end: string }[],
  dependencies?: NegotiationDependencies,
  acceptedTime?: { start: string; end: string },
): Promise<{ success: boolean; message: string }> {
  const collaborators = dependencies ?? functionalDependencies(supabase)
  try {
    // Load message
    const { data: msg } = await supabase
      .from('agent_messages')
      .select('*')
      .eq('id', messageId)
      .single()

    if (!msg) return { success: false, message: 'Message not found' }

    // Get user's agent
    const profile = await collaborators.identity.getOrCreateProfile(userId)

    // Load negotiation
    const { data: negotiation } = await supabase
      .from('agent_negotiations')
      .select('*')
      .eq('conversation_id', msg.conversation_id)
      .single()

    if (!negotiation) return { success: false, message: 'Negotiation not found' }
    if (msg.to_agent_id !== profile.id || msg.status !== 'pending'
      || !['meeting_proposal', 'counter_proposal'].includes(msg.message_type)
      || ['agreed', 'declined', 'cancelled', 'expired'].includes(negotiation.status)) {
      return { success: false, message: 'This proposal is no longer available.' }
    }
    const decisionPayload = msg.payload as MeetingProposalPayload | CounterProposalPayload

    if (decision === 'accept') {
      // Legacy callers select the first time. Never trust client-supplied event times.
      const times = 'proposedTimes' in decisionPayload
        ? decisionPayload.proposedTimes
        : decisionPayload.alternativeTimes
      const slot = acceptedTime === undefined ? times?.[0] : times?.find(time =>
        time.start === acceptedTime?.start && time.end === acceptedTime?.end)

      if (!slot) return { success: false, message: 'No time slot to accept' }

      const title = negotiation.subject ?? 'Meeting'
      const eventIds = await createEventsForBothParties(
        supabase,
        userId,
        msg.from_agent_id,
        msg.conversation_id,
        title,
        slot.start,
        slot.end
      )

      const acceptPayload: AcceptPayload = {
        acceptedTime: slot,
        eventId: eventIds[0],
        conferencing: decisionPayload.conferencing,
      }

      await collaborators.messenger.send(profile.id, msg.from_agent_id, msg.conversation_id, 'accept', acceptPayload)

      await supabase
        .from('agent_negotiations')
        .update({
          status: 'agreed',
          agreed_time_start: slot.start,
          agreed_time_end: slot.end,
          resulting_event_ids: eventIds,
          updated_at: new Date().toISOString(),
        })
        .eq('id', negotiation.id)

      await supabase
        .from('agent_messages')
        .update({ user_confirmed: true })
        .eq('id', messageId)
      await collaborators.messenger.markProcessed(messageId)

      return { success: true, message: `Accepted. Meeting "${title}" scheduled.` }
    }

    if (decision === 'decline') {
      const declinePayload: DeclinePayload = {
        reason: 'Declined by user.',
        suggestReschedule: false,
      }

      await collaborators.messenger.send(profile.id, msg.from_agent_id, msg.conversation_id, 'decline', declinePayload)

      await supabase
        .from('agent_negotiations')
        .update({ status: 'declined', updated_at: new Date().toISOString() })
        .eq('id', negotiation.id)

      await supabase
        .from('agent_messages')
        .update({ user_confirmed: false })
        .eq('id', messageId)
      await collaborators.messenger.markProcessed(messageId)

      return { success: true, message: 'Meeting declined.' }
    }

    if (decision === 'counter') {
      if (!counterTimes || counterTimes.length === 0) {
        return { success: false, message: 'Counter-proposal requires alternative times.' }
      }

      const counterPayload: CounterProposalPayload = {
        reason: 'User proposed alternative times.',
        alternativeTimes: counterTimes,
        title: negotiation.subject ?? decisionPayload.title,
        conferencing: decisionPayload.conferencing,
      }

      await collaborators.messenger.send(profile.id, msg.from_agent_id, msg.conversation_id, 'counter_proposal', counterPayload)

      await supabase
        .from('agent_negotiations')
        .update({
          round_count: (negotiation.round_count ?? 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', negotiation.id)
      await collaborators.messenger.markProcessed(messageId)

      return { success: true, message: 'Counter-proposal sent.' }
    }

    return { success: false, message: 'Invalid decision.' }

  } catch (err) {
    return { success: false, message: err instanceof Error ? err.message : String(err) }
  }
}

/** Application service for negotiation. Collaborators are ports rather than
 * module globals, so alternate policies and isolated tests can be injected
 * without bypassing the canonical persistence flow. */
export class NegotiationEngine {
  private readonly dependencies: NegotiationDependencies

  constructor(
    private readonly supabase: SupabaseClient,
    dependencies: Partial<NegotiationDependencies> = {},
  ) {
    this.dependencies = {
      identity: dependencies.identity ?? new AgentIdentityService(supabase),
      messenger: dependencies.messenger ?? new AgentMessenger(supabase),
      alternativeFinder: dependencies.alternativeFinder ?? new AlternativeTimeFinder(),
      scorer: dependencies.scorer ?? new MeetingScorer(),
    }
  }

  /** Treats a chat reply approving the proposal as permission to prepare the draft. */
  sendNegotiationProposalEmail(userId: string, proposal: PendingEmailProposal): Promise<{ sent: false; held?: boolean }> {
    return sendNegotiationProposalEmail(this.supabase, userId, proposal)
  }

  initiateMeetingNegotiation(
    userId: string,
    targetEmail: string,
    request: NegotiationRequest,
    options?: { requireEmailConfirmation?: boolean },
  ): Promise<NegotiationResult> {
    return initiateMeetingNegotiation(this.supabase, userId, targetEmail, request, options, this.dependencies)
  }

  processIncomingMessage(agentId: string, messageId: string): Promise<ProcessResult> {
    return processIncomingMessage(this.supabase, agentId, messageId, this.dependencies)
  }

  handleUserDecision(
    userId: string,
    messageId: string,
    decision: 'accept' | 'decline' | 'counter',
    counterTimes?: { start: string; end: string }[],
    acceptedTime?: { start: string; end: string },
  ): Promise<{ success: boolean; message: string }> {
    return handleUserDecision(this.supabase, userId, messageId, decision, counterTimes, this.dependencies, acceptedTime)
  }
}

// ── Helpers ────────────────────────────────────────────────────────────

const NEGOTIATED_EVENT_FIELDS = [
  'id',
  'title',
  'description',
  'location',
  'start_time',
  'end_time',
  'status',
  'all_day',
  'recurrence_rule',
  'version',
].join(',')

function normalizeEventIds(value: unknown): string[] {
  return Array.isArray(value)
    ? Array.from(new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0)))
    : []
}

function negotiatedEventCommandId(conversationId: string, userId: string): string {
  return `agent-negotiation:${conversationId}:user:${userId}`
}

async function findNegotiatedEvent(
  db: SupabaseClient,
  userId: string,
  conversationId: string,
  knownEventIds: string[],
): Promise<NegotiatedEvent | null> {
  if (knownEventIds.length > 0) {
    const { data } = await (db as any)
      .from('user_events')
      .select(NEGOTIATED_EVENT_FIELDS)
      .eq('user_id', userId)
      .in('id', knownEventIds)
      .limit(1)
      .maybeSingle()
    if (data) return data as NegotiatedEvent
  }

  const { data } = await (db as any)
    .from('user_events')
    .select(NEGOTIATED_EVENT_FIELDS)
    .eq('user_id', userId)
    .eq('last_command_id', negotiatedEventCommandId(conversationId, userId))
    .maybeSingle()
  return data ? data as NegotiatedEvent : null
}

async function createOrFindNegotiatedEvent(
  db: SupabaseClient,
  userId: string,
  conversationId: string,
  title: string,
  start: string,
  end: string,
  knownEventIds: string[],
): Promise<NegotiatedEvent> {
  const existing = await findNegotiatedEvent(db, userId, conversationId, knownEventIds)
  if (existing) return existing

  // REM-012: a negotiated meeting has no per-event reminder choice, so it takes
  // the owner's account default like any other new event.
  const reminderSchedule = await defaultScheduleForNewEvent(db, userId, { start_time: start, all_day: false })
  const { data, error } = await (db as any)
    .from('user_events')
    .insert({
      user_id: userId,
      title,
      description: null,
      location: null,
      start_time: start,
      end_time: end,
      status: 'confirmed',
      source: 'negotiation',
      all_day: false,
      reminder_schedule: reminderSchedule,
      last_command_id: negotiatedEventCommandId(conversationId, userId),
    })
    .select(NEGOTIATED_EVENT_FIELDS)
    .single()

  if (data) {
    await enqueueNewEventReminders(db, {
      ...(data as NegotiatedEvent),
      user_id: userId,
      source: 'negotiation',
      reminder_schedule: reminderSchedule,
    })
    return data as NegotiatedEvent
  }

  // A concurrent processor may have won the partial unique index on
  // (user_id,last_command_id). Recover that row instead of creating another.
  const recovered = await findNegotiatedEvent(db, userId, conversationId, [])
  if (recovered) return recovered
  throw new Error(error?.message ?? 'Failed to create negotiated event')
}

function validConferencing(value: unknown): value is 'meet' | 'zoom' | 'teams' {
  return value === 'meet' || value === 'zoom' || value === 'teams'
}

async function resolveAcceptedConferencing(
  supabase: SupabaseClient,
  conversationId: string,
  acceptedValue: unknown,
  messenger?: NegotiationMessenger,
): Promise<'meet' | 'zoom' | 'teams' | null> {
  if (validConferencing(acceptedValue)) return acceptedValue

  // Backward compatibility for proposals created before AcceptPayload carried
  // the provider explicitly.
  try {
    const messages = messenger
      ? await messenger.getConversation(conversationId)
      : await getConversationMessages(supabase, conversationId)
    const proposal = messages.find((message) => message.messageType === 'meeting_proposal')
    const value = (proposal?.payload as MeetingProposalPayload | undefined)?.conferencing
    return validConferencing(value) ? value : null
  } catch {
    return null
  }
}

function failedConferencing(
  type: 'meet' | 'zoom' | 'teams',
  error: string,
): ConferencingResult {
  return {
    type,
    conferenceLink: null,
    conferenceId: null,
    conferenceHostLink: null,
    conferenceMetadata: {},
    status: 'failed',
    error,
  }
}

async function attachNegotiatedConferencing(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
  event: NegotiatedEvent,
  conferencing: 'meet' | 'zoom' | 'teams',
): Promise<ConferencingResult> {
  if (conferencing === 'zoom') {
    return failedConferencing('zoom', 'Zoom meeting creation is still in progress')
  }

  const provider = conferencing === 'meet' ? 'google' as const : 'microsoft' as const
  try {
    const resolution = await resolveCalendarDestinations(supabase as never, userId, {
      providers: [provider],
    })
    if (resolution.calendars.length === 0) {
      return failedConferencing(
        conferencing,
        resolution.warnings[0] ?? `No writable ${provider} calendar is connected`,
      )
    }

    const outcomes = await createProviderReplicas(supabase as never, {
      userId,
      commandId: `agent-negotiation:${conversationId}:conference`,
      event,
      calendars: resolution.calendars,
      timezone: 'UTC',
      addMeet: conferencing === 'meet',
      addTeams: conferencing === 'teams',
    })
    const outcome = outcomes.find((candidate) => candidate.provider === provider)
    if (outcome?.conferencing && outcome.conferencing.type !== 'none') {
      return outcome.conferencing
    }
    return failedConferencing(
      conferencing,
      outcome?.error ?? `${conferencing === 'meet' ? 'Google Meet' : 'Microsoft Teams'} link creation failed`,
    )
  } catch (error) {
    return failedConferencing(
      conferencing,
      error instanceof Error ? error.message : 'Conferencing provider failed',
    )
  }
}

async function copyConferenceToNegotiatedEvents(
  eventIds: string[],
  conferencing: ConferencingResult,
): Promise<boolean> {
  if (!conferencing.conferenceLink || eventIds.length === 0) return false
  try {
    const { createAdminClient } = await import('@/lib/supabase/admin')
    const admin = createAdminClient()
    const { error } = await (admin as any).from('user_events').update({
      conference_type: conferencing.type,
      conference_link: conferencing.conferenceLink,
      conference_id: conferencing.conferenceId,
      conference_host_link: conferencing.conferenceHostLink,
      conference_metadata: conferencing.conferenceMetadata,
      updated_at: new Date().toISOString(),
    }).in('id', eventIds)
    if (error) throw error
    return true
  } catch (error) {
    console.error('[negotiator.conferenceCopy.failed]', {
      eventCount: eventIds.length,
      error: error instanceof Error ? error.message : String(error),
    })
    return false
  }
}

function negotiatedConferenceMessage(
  title: string,
  requested: 'meet' | 'zoom' | 'teams' | null,
  conferencing: ConferencingResult | null,
  eventCount: number,
  conferenceCopied: boolean,
): string {
  const base = eventCount > 1
    ? `Accepted. Meeting "${title}" was added to both calendars.`
    : `Accepted. Meeting "${title}" was added to your calendar.`
  if (!requested) return base
  if (conferencing?.status === 'success' && conferencing.conferenceLink) {
    if (!conferenceCopied) {
      return `${base} The ${requested === 'meet' ? 'Google Meet' : 'Microsoft Teams'} link was created, but syncing it to the ScholarCal event is still pending.`
    }
    return `${base} ${requested === 'meet' ? 'Google Meet' : 'Microsoft Teams'} link created.`
  }
  if (conferencing?.status === 'pending') {
    return `${base} The Google Meet link is still being generated.`
  }
  if (requested === 'zoom') {
    return `${base} The Zoom link was not created because Zoom meeting creation is still in progress.`
  }
  return `${base} The ${requested === 'meet' ? 'Google Meet' : 'Microsoft Teams'} link could not be created: ${conferencing?.error ?? 'provider unavailable'}.`
}

async function createEventsForBothParties(
  supabase: SupabaseClient,
  localUserId: string,
  remoteAgentId: string,
  conversationId: string,
  title: string,
  start: string,
  end: string
): Promise<string[]> {
  const eventIds: string[] = []

  // Stable per-user command keys make responder retries converge on the same
  // local events. The accept handler reuses the initiator event instead of
  // inserting the duplicate that the old two-sided flow produced.
  const localEvent = await createOrFindNegotiatedEvent(
    supabase,
    localUserId,
    conversationId,
    title,
    start,
    end,
    [],
  )
  eventIds.push(localEvent.id)

  // Create event for remote user
  const { data: remoteAgent } = await supabase
    .from('agent_profiles')
    .select('user_id')
    .eq('id', remoteAgentId)
    .single()

  if (remoteAgent?.user_id) {
    try {
      const { createAdminClient } = await import('@/lib/supabase/admin')
      const admin = createAdminClient()
      const remoteEvent = await createOrFindNegotiatedEvent(
        admin as any,
        remoteAgent.user_id,
        conversationId,
        title,
        start,
        end,
        [],
      )
      eventIds.push(remoteEvent.id)
    } catch (remoteEventError) {
      console.error('[negotiator.remoteEvent.failed]', {
        remoteAgentId: remoteAgentId,
        error: remoteEventError instanceof Error ? remoteEventError.message : String(remoteEventError),
      })
    }
  }

  return eventIds
}
