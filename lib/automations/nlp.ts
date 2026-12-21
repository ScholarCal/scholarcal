import type { AutomationStep } from './schema'

type InboxProvider = 'google' | 'microsoft'
type CleanupMode = 'safe' | 'deep'
type ProductTier = 'free' | 'pro' | 'max' | 'team_pro' | 'team_max' | 'dev'

function hasAny(text: string, terms: string[]): boolean {
  return terms.some((term) => text.includes(term))
}

function detectInboxProvider(prompt: string): InboxProvider | null {
  const normalized = prompt.toLowerCase()
  if (
    normalized.includes('gmail') ||
    normalized.includes('google mail') ||
    normalized.includes('google inbox')
  ) {
    return 'google'
  }

  if (
    normalized.includes('outlook') ||
    normalized.includes('microsoft mail') ||
    normalized.includes('hotmail')
  ) {
    return 'microsoft'
  }

  return null
}

function buildGmailQueryFromIntent(normalized: string): string | null {
  const parts: string[] = []

  // For spam/junk, we search the spam folder directly — Gmail files "junk" as spam
  if (hasAny(normalized, ['spam', 'junk'])) parts.push('in:spam')
  // For promos/social/newsletters, only target ones actually in inbox
  if (hasAny(normalized, ['promo', 'promotions', 'promotional'])) parts.push('in:inbox category:promotions')
  if (hasAny(normalized, ['newsletter', 'newsletters', 'subscription'])) parts.push('in:inbox category:updates')
  if (hasAny(normalized, ['social', 'social media'])) parts.push('in:inbox category:social')
  if (hasAny(normalized, ['unread'])) parts.push('in:inbox is:unread')
  if (hasAny(normalized, ['old', 'older'])) parts.push('in:inbox older_than:30d')

  // If no specific category detected but it's a general cleanup, target promotions + social in inbox
  if (parts.length === 0 && hasAny(normalized, ['clean', 'cleanup', 'clear'])) {
    return 'in:inbox (category:promotions OR category:social OR category:forums OR category:updates)'
  }

  if (parts.length === 0) return null
  if (parts.length === 1) return parts[0]
  return `(${parts.join(') OR (')})`
}

export function draftAutomationFromPrompt(
  prompt: string,
  options?: { inboxProvider?: InboxProvider; cleanupMode?: CleanupMode; productTier?: ProductTier },
): { name: string; steps: AutomationStep[]; missing: string[] } {
  const normalized = prompt.toLowerCase()
  const steps: AutomationStep[] = []
  const missing: string[] = []

  const isCleanupVerb = hasAny(normalized, ['clean', 'cleanup', 'clear', 'archive', 'delete', 'remove', 'trash'])
  const isInboxLikeTarget = hasAny(normalized, ['inbox', 'email', 'emails', 'gmail', 'outlook', 'spam', 'junk', 'promo', 'promotions', 'newsletter', 'newsletters'])
  const isSendIntent = (normalized.includes('send') || normalized.includes('reply')) && normalized.includes('email')
  const senderAddressMatch = prompt.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)
  // "mark everything as read", "mark all inbox email as read",
  // "read all emails from alerts@example.com" — a mark-as-read cleanup, not a send.
  const isMarkReadIntent = !isSendIntent && !isCleanupVerb && normalized.includes('read')
    && (normalized.includes('mark')
      || (senderAddressMatch !== null && normalized.includes('from')))

  if ((isCleanupVerb && isInboxLikeTarget) || isMarkReadIntent) {
    const provider = detectInboxProvider(prompt) ?? options?.inboxProvider
    if (!provider) {
      missing.push('inbox_provider')
    }

    const requestedDestructive = isMarkReadIntent
      ? false
      : options?.cleanupMode === 'deep'
        ? true
        : options?.cleanupMode === 'safe'
          ? false
          : (normalized.includes('trash') || normalized.includes('delete'))
    const productTier = options?.productTier ?? 'dev'
    const destructiveAllowed = productTier !== 'free'
    const destructive = requestedDestructive && destructiveAllowed
    if (requestedDestructive && !destructiveAllowed) {
      missing.push('upgrade_required:gmail_clean_destructive')
    }

    const cleanActions = isMarkReadIntent
      ? ['mark_read']
      : destructive
        ? ['trash']
        : ['archive', 'mark_read']
    const useGmailContract = provider === 'google'

    // Build a Gmail search query from the user's intent
    const query = isMarkReadIntent
      ? (senderAddressMatch && normalized.includes('from')
        ? `in:inbox from:${senderAddressMatch[0].toLowerCase()}`
        : 'in:inbox is:unread')
      : buildGmailQueryFromIntent(normalized)

    steps.push({
      contract: useGmailContract ? 'gmail.clean' : 'inbox.clean',
      risk: destructive ? 'HIGH' : 'LOW',
      confirm: destructive,
      depends_on: [],
      preconditions: ['inbox.provider_connected'],
      postconditions: ['inbox.cleaned'],
      write_set: ['inbox_messages.labels', 'inbox_messages.is_read'],
      ttl_seconds: 1800,
      payload: {
        max_items: 150,
        allowed_actions: cleanActions,
        cleanup_mode: destructive ? 'deep' : 'safe',
        ...(provider ? { provider } : {}),
        ...(query ? { query } : {}),
      },
    })
  }

  if ((normalized.includes('send') || normalized.includes('reply')) && normalized.includes('email')) {
    const productTier = options?.productTier ?? 'dev'
    if (productTier === 'free') {
      missing.push('upgrade_required:gmail_send')
      return {
        name: `Automation: ${prompt.slice(0, 50)}`,
        steps,
        missing,
      }
    }
    const emailMatch = prompt.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)
    if (!emailMatch) {
      missing.push('recipient email address')
    }

    const provider = detectInboxProvider(prompt) ?? options?.inboxProvider ?? 'google'
    const gmailContract = provider === 'google' && (
      normalized.includes('gmail') || normalized.includes('google mail') || normalized.includes('google inbox')
    )

    steps.push({
      contract: gmailContract ? 'gmail.send' : 'email.send',
      risk: 'HIGH',
      confirm: true,
      depends_on: [],
      preconditions: ['mail.provider_connected', 'mail.recipient_valid'],
      postconditions: ['mail.sent'],
      write_set: ['sent_emails', 'provider.mail.outbound'],
      ttl_seconds: 3600,
      payload: {
        provider,
        to: emailMatch ? [emailMatch[0]] : [],
        subject: 'Draft subject',
        body: 'Draft body',
      },
    })
  }

  if ((normalized.includes('read') || normalized.includes('show')) && (normalized.includes('gmail') || normalized.includes('google inbox'))) {
    steps.push({
      contract: 'gmail.read',
      risk: 'LOW',
      confirm: false,
      depends_on: [],
      preconditions: ['mail.provider_connected'],
      postconditions: ['mail.read'],
      write_set: ['provider.mail.read'],
      ttl_seconds: 1200,
      payload: {
        max_items: 25,
        provider: 'google',
      },
    })
  }

  if (normalized.includes('schedule') && normalized.includes('task')) {
    missing.push('task_id')
    missing.push('start_time')
    missing.push('end_time')
    steps.push({
      contract: 'task.schedule_block',
      risk: 'MED',
      confirm: true,
      depends_on: [],
      preconditions: ['task.exists'],
      postconditions: ['task.block_scheduled'],
      write_set: ['task_blocks', 'events'],
      ttl_seconds: 3600,
      payload: {
        task_id: '',
        start_time: '',
        end_time: '',
        tentative: true,
      },
    })
  }

  if (steps.length === 0) {
    missing.push('No supported automation intent detected (supported: inbox clean, gmail read, email send, task schedule)')
  }

  return {
    name: `Automation: ${prompt.slice(0, 50)}`,
    steps,
    missing,
  }
}
