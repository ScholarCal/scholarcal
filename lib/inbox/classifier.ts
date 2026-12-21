/**
 * Two-tier email classifier.
 * Tier 1: rule-based (zero LLM cost)
 * Tier 2: LLM-based (for ambiguous messages)
 */

export type ClassificationResult = {
  category: 'scheduling' | 'action_required' | 'informational' | 'marketing' | 'social' | 'updates' | 'forums' | 'other'
  priorityScore: number // 0.0 – 1.0
  suggestedAction: 'reply' | 'archive' | 'schedule' | 'review' | 'none'
  reasoning: string
  tier: 1 | 2
}

export type EmailForClassification = {
  fromEmail: string
  fromName: string | null
  subject: string | null
  snippet: string
  labels: string[]
  hasAttachments: boolean
  importance: 'low' | 'normal' | 'high'
}

export type ClassifierContext = {
  knownContactEmails: Set<string>
  frequentSenderEmails: Set<string>
}

// ── Tier 1: Rule-based classification ──

const NEWSLETTER_PATTERNS = [
  /unsubscribe/i,
  /newsletter/i,
  /weekly\s+digest/i,
  /daily\s+roundup/i,
  /noreply@/i,
  /no-reply@/i,
  /marketing@/i,
  /promo(tions)?@/i,
]

const CALENDAR_PATTERNS = [
  /invitation:/i,
  /invite:/i,
  /calendar\s+event/i,
  /accepted:\s/i,
  /declined:\s/i,
  /tentative:\s/i,
  /rsvp/i,
  /meeting\s+request/i,
]

const ACTION_PATTERNS = [
  /action\s+required/i,
  /please\s+review/i,
  /needs?\s+your\s+(approval|review|input|attention)/i,
  /deadline/i,
  /urgent/i,
  /asap/i,
  /by\s+(end\s+of\s+day|eod|cob|tomorrow|friday)/i,
]

const SOCIAL_PATTERNS = [
  /linkedin/i,
  /facebook/i,
  /twitter/i,
  /instagram/i,
  /@(linkedin|facebook|twitter|instagram)\./i,
]

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some(p => p.test(text))
}

/**
 * Tier 1 classifier — deterministic rules, no LLM cost.
 * Returns null if no confident classification (should escalate to Tier 2).
 */
export function classifyTier1(
  email: EmailForClassification,
  context: ClassifierContext
): ClassificationResult | null {
  const text = `${email.subject ?? ''} ${email.snippet}`

  // Calendar/scheduling invites
  if (matchesAny(text, CALENDAR_PATTERNS) || email.labels.some(l => l.toLowerCase().includes('calendar'))) {
    return {
      category: 'scheduling',
      priorityScore: context.knownContactEmails.has(email.fromEmail) ? 0.8 : 0.5,
      suggestedAction: 'schedule',
      reasoning: 'Contains calendar/meeting invitation keywords.',
      tier: 1,
    }
  }

  // Newsletters / marketing
  if (matchesAny(text, NEWSLETTER_PATTERNS) || email.labels.some(l =>
    l === 'CATEGORY_PROMOTIONS' || l === 'CATEGORY_UPDATES'
  )) {
    return {
      category: 'marketing',
      priorityScore: 0.1,
      suggestedAction: 'archive',
      reasoning: 'Newsletter or marketing email detected.',
      tier: 1,
    }
  }

  // Social notifications
  if (matchesAny(email.fromEmail, SOCIAL_PATTERNS) || email.labels.includes('CATEGORY_SOCIAL')) {
    return {
      category: 'social',
      priorityScore: 0.15,
      suggestedAction: 'archive',
      reasoning: 'Social media notification.',
      tier: 1,
    }
  }

  // Action required
  if (matchesAny(text, ACTION_PATTERNS) || email.importance === 'high') {
    return {
      category: 'action_required',
      priorityScore: context.frequentSenderEmails.has(email.fromEmail) ? 0.9 : 0.7,
      suggestedAction: 'review',
      reasoning: email.importance === 'high' ? 'Marked high importance.' : 'Contains action-required keywords.',
      tier: 1,
    }
  }

  // Known frequent sender → higher priority informational
  if (context.frequentSenderEmails.has(email.fromEmail)) {
    return {
      category: 'informational',
      priorityScore: 0.6,
      suggestedAction: 'review',
      reasoning: 'From a frequent contact.',
      tier: 1,
    }
  }

  // Forums label
  if (email.labels.includes('CATEGORY_FORUMS')) {
    return {
      category: 'forums',
      priorityScore: 0.2,
      suggestedAction: 'archive',
      reasoning: 'Forum/discussion thread.',
      tier: 1,
    }
  }

  // No confident match — needs Tier 2
  return null
}

/**
 * Build a prompt for Tier 2 LLM classification.
 */
export function buildClassifierPrompt(
  email: EmailForClassification,
  context: ClassifierContext
): string {
  const isKnown = context.knownContactEmails.has(email.fromEmail)
  const isFrequent = context.frequentSenderEmails.has(email.fromEmail)

  return `Classify this email. Return JSON only.

From: ${email.fromName ?? email.fromEmail} <${email.fromEmail}>
Subject: ${email.subject ?? '(no subject)'}
Snippet: ${email.snippet}
Has attachments: ${email.hasAttachments}
Sender relationship: ${isFrequent ? 'frequent contact' : isKnown ? 'known contact' : 'unknown'}

Return: {"category":"scheduling|action_required|informational|marketing|social|updates|forums|other","priorityScore":0.0-1.0,"suggestedAction":"reply|archive|schedule|review|none","reasoning":"..."}`
}

/**
 * Parse Tier 2 LLM response.
 */
export function parseTier2Response(response: string): ClassificationResult | null {
  try {
    const jsonMatch = response.match(/\{[\s\S]*\}/)
    if (!jsonMatch) return null

    const parsed = JSON.parse(jsonMatch[0])
    const validCategories = ['scheduling', 'action_required', 'informational', 'marketing', 'social', 'updates', 'forums', 'other']
    const validActions = ['reply', 'archive', 'schedule', 'review', 'none']

    if (!validCategories.includes(parsed.category)) return null
    if (!validActions.includes(parsed.suggestedAction)) return null

    return {
      category: parsed.category,
      priorityScore: Math.max(0, Math.min(1, Number(parsed.priorityScore) || 0.5)),
      suggestedAction: parsed.suggestedAction,
      reasoning: String(parsed.reasoning || 'LLM classification'),
      tier: 2,
    }
  } catch {
    return null
  }
}
