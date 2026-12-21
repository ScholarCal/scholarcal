/**
 * Triage pipeline — batch processes untriaged inbox messages.
 * Applies Tier 1 classification, optionally Tier 2 for ambiguous.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  classifyTier1,
  buildClassifierPrompt,
  parseTier2Response,
  type EmailForClassification,
  type ClassifierContext,
  type ClassificationResult,
} from './classifier'
import { buildSummaryPrompt, parseSummaryResponse } from './summarizer'

export type TriageOptions = {
  batchSize?: number      // max messages to process (default 50)
  llmBudget?: number      // max LLM calls per run (default 10)
  llmFn?: (prompt: string) => Promise<string>  // LLM call function
}

export type TriageResult = {
  processed: number
  tier1Classified: number
  tier2Classified: number
  summarized: number
  errors: number
}

/**
 * Run triage on untriaged messages for a user.
 */
export async function runTriagePipeline(
  supabase: SupabaseClient,
  userId: string,
  options?: TriageOptions
): Promise<TriageResult> {
  const batchSize = options?.batchSize ?? 50
  const llmBudget = options?.llmBudget ?? 10
  const llmFn = options?.llmFn

  const result: TriageResult = {
    processed: 0,
    tier1Classified: 0,
    tier2Classified: 0,
    summarized: 0,
    errors: 0,
  }

  // 1. Fetch untriaged messages
  const { data: messages, error: fetchError } = await supabase
    .from('inbox_messages')
    .select('id, from_email, from_name, subject, snippet, body_preview, labels, has_attachments, importance')
    .eq('user_id', userId)
    .is('triaged_at', null)
    .order('received_at', { ascending: false })
    .limit(batchSize)

  if (fetchError || !messages || messages.length === 0) {
    return result
  }

  // 2. Build classifier context
  const { data: contacts } = await supabase
    .from('contacts')
    .select('email')
    .eq('user_id', userId)

  const knownContactEmails = new Set((contacts ?? []).map(c => c.email))

  // Frequent senders: those who emailed 3+ times
  const { data: frequentSenders } = await supabase
    .from('inbox_messages')
    .select('from_email')
    .eq('user_id', userId)
    .limit(500)

  const senderCounts = new Map<string, number>()
  for (const msg of frequentSenders ?? []) {
    senderCounts.set(msg.from_email, (senderCounts.get(msg.from_email) ?? 0) + 1)
  }
  const frequentSenderEmails = new Set(
    [...senderCounts.entries()].filter(([, count]) => count >= 3).map(([email]) => email)
  )

  const context: ClassifierContext = { knownContactEmails, frequentSenderEmails }

  // 3. Process each message
  let llmCallsUsed = 0

  for (const msg of messages) {
    const email: EmailForClassification = {
      fromEmail: msg.from_email,
      fromName: msg.from_name,
      subject: msg.subject,
      snippet: msg.snippet ?? '',
      labels: msg.labels ?? [],
      hasAttachments: msg.has_attachments ?? false,
      importance: msg.importance ?? 'normal',
    }

    let classification: ClassificationResult | null = classifyTier1(email, context)

    if (classification) {
      result.tier1Classified++
    } else if (llmFn && llmCallsUsed < llmBudget) {
      // Tier 2: LLM classification
      try {
        const prompt = buildClassifierPrompt(email, context)
        const response = await llmFn(prompt)
        classification = parseTier2Response(response)
        if (classification) {
          result.tier2Classified++
          llmCallsUsed++
        }
      } catch {
        result.errors++
      }
    }

    // Default classification if both tiers fail
    if (!classification) {
      classification = {
        category: 'other',
        priorityScore: knownContactEmails.has(msg.from_email) ? 0.5 : 0.3,
        suggestedAction: 'review',
        reasoning: 'Could not classify — defaulting to review.',
        tier: 1,
      }
    }

    // Summarize if LLM available and budget permits
    let aiSummary: string | null = null
    if (llmFn && llmCallsUsed < llmBudget && classification.priorityScore >= 0.5) {
      try {
        const summaryPrompt = buildSummaryPrompt({
          fromEmail: msg.from_email,
          fromName: msg.from_name,
          subject: msg.subject,
          bodyPreview: msg.body_preview,
          snippet: msg.snippet ?? '',
        })
        const summaryResponse = await llmFn(summaryPrompt)
        const parsed = parseSummaryResponse(summaryResponse)
        if (parsed) {
          aiSummary = parsed.summary
          result.summarized++
          llmCallsUsed++
        }
      } catch {
        // Best-effort
      }
    }

    // 4. Update the message
    const { error: updateError } = await supabase
      .from('inbox_messages')
      .update({
        category: classification.category,
        priority_score: classification.priorityScore,
        ai_summary: aiSummary,
        triaged_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', msg.id)

    if (updateError) {
      result.errors++
    } else {
      result.processed++
    }
  }

  return result
}
