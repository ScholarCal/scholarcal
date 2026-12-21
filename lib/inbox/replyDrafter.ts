/**
 * Smart email reply drafter — builds prompts and parses replies.
 */

export type OriginalMessage = {
  fromEmail: string
  fromName: string | null
  subject: string | null
  bodyPreview: string | null
  receivedAt: string
}

export type UserContext = {
  userName: string
  userEmail: string
  role?: string
}

export type DraftReply = {
  subject: string
  body: string
  to: string[]
  suggestedTone: 'formal' | 'casual' | 'brief'
}

/**
 * Build a prompt to generate a draft reply to an email.
 */
export function buildReplyPrompt(
  originalMessage: OriginalMessage,
  userContext: UserContext,
  threadHistory: string[],
  instructions?: string
): string {
  const threadPart = threadHistory.length > 0
    ? `\nThread context:\n${threadHistory.slice(-3).join('\n---\n')}`
    : ''

  const instructionsPart = instructions
    ? `\nUser instructions: ${instructions}`
    : ''

  return `Draft a reply to this email. Return JSON only.

Original email:
From: ${originalMessage.fromName ?? originalMessage.fromEmail} <${originalMessage.fromEmail}>
Subject: ${originalMessage.subject ?? '(no subject)'}
Received: ${originalMessage.receivedAt}
Body: ${(originalMessage.bodyPreview ?? '').slice(0, 1500)}
${threadPart}

Replying as: ${userContext.userName} <${userContext.userEmail}>${userContext.role ? ` (${userContext.role})` : ''}
${instructionsPart}

Return: {"subject":"Re: ...","body":"reply text","suggestedTone":"formal|casual|brief"}`
}

/**
 * Parse LLM reply draft response.
 */
export function parseReplyResponse(response: string): DraftReply | null {
  try {
    const jsonMatch = response.match(/\{[\s\S]*\}/)
    if (!jsonMatch) return null

    const parsed = JSON.parse(jsonMatch[0])
    const validTones = ['formal', 'casual', 'brief']

    return {
      subject: String(parsed.subject || 'Re:'),
      body: String(parsed.body || ''),
      to: [], // filled by caller from original message
      suggestedTone: validTones.includes(parsed.suggestedTone) ? parsed.suggestedTone : 'formal',
    }
  } catch {
    return null
  }
}
