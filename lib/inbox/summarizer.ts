/**
 * Email summarizer — builds prompts for 1-line summary + action items.
 */

export type EmailForSummary = {
  fromEmail: string
  fromName: string | null
  subject: string | null
  bodyPreview: string | null
  snippet: string
}

export type EmailSummary = {
  summary: string
  actionItems: string[]
}

/**
 * Build a prompt for email summarization.
 */
export function buildSummaryPrompt(email: EmailForSummary): string {
  const body = email.bodyPreview ?? email.snippet

  return `Summarize this email in one concise sentence and list any action items. Return JSON only.

From: ${email.fromName ?? email.fromEmail}
Subject: ${email.subject ?? '(no subject)'}
Body: ${body.slice(0, 1000)}

Return: {"summary":"one-sentence summary","actionItems":["action 1","action 2"]}`
}

/**
 * Parse LLM summary response.
 */
export function parseSummaryResponse(response: string): EmailSummary | null {
  try {
    const jsonMatch = response.match(/\{[\s\S]*\}/)
    if (!jsonMatch) return null

    const parsed = JSON.parse(jsonMatch[0])
    return {
      summary: String(parsed.summary || ''),
      actionItems: Array.isArray(parsed.actionItems)
        ? parsed.actionItems.map(String)
        : [],
    }
  } catch {
    return null
  }
}
