import { callOpenAI } from './openai'
import { commitEvent, type CommitResult } from '@/lib/scheduling/commitEvent'

export type ActionItem = {
  owner_name: string | null
  owner_email: string | null
  task: string
  due_at: string | null
  deliverable: string | null
  confidence: number
}

const ACTION_ITEMS_SYSTEM_PROMPT = `You are a meeting analyst. Given a meeting transcript, extract action items as a JSON array. Each element must have:
- "task": description of the action item
- "owner_name": name of the person responsible (null if unknown)
- "owner_email": email of the owner if mentioned (null if unknown)
- "due_at": ISO 8601 date string if a deadline is mentioned (null if none)
- "deliverable": specific deliverable if mentioned (null if none)
- "confidence": a number between 0 and 1 indicating confidence

Respond ONLY with a valid JSON array, no markdown fences or extra text.`

export function extractActionItemsRegex(transcript: string): ActionItem[] {
  return transcript
    .split('\n')
    .map((x) => x.trim())
    .filter((line) => /action item|todo|next action/i.test(line))
    .map((line) => {
      const owner = line.match(/^([A-Za-z][A-Za-z\s]+):/)
      const email = line.match(/<([^>]+@[^>]+)>/)
      const due = line.match(/by\s(\d{4}-\d{2}-\d{2})/i)
      return {
        owner_name: owner ? owner[1].trim() : null,
        owner_email: email ? email[1] : null,
        task: line,
        due_at: due ? new Date(`${due[1]}T00:00:00.000Z`).toISOString() : null,
        deliverable: null,
        confidence: 0.7,
      }
    })
}

export async function extractActionItems(transcript: string): Promise<ActionItem[]> {
  const raw = await callOpenAI(ACTION_ITEMS_SYSTEM_PROMPT, transcript, { transcriptTask: { sharedTranscriptPrefix: true } })
  if (raw) {
    try {
      const parsed = JSON.parse(raw)
      if (
        Array.isArray(parsed) &&
        parsed.every((item: any) => typeof item.task === 'string' && typeof item.confidence === 'number')
      ) {
        return parsed.map((item: any) => ({
          owner_name: item.owner_name ?? null,
          owner_email: item.owner_email ?? null,
          task: item.task,
          due_at: item.due_at ?? null,
          deliverable: item.deliverable ?? null,
          confidence: item.confidence,
        }))
      }
    } catch {
      // JSON parse failed — fall through to regex
    }
  }
  return extractActionItemsRegex(transcript)
}

export async function processMeetingActionItems({ db, meetingId, userId }: { db: any; meetingId: string; userId: string }) {
  const { data: segments, error: segError } = await db
    .from('meeting_transcript_segments')
    .select('text')
    .eq('meeting_id', meetingId)
    .eq('user_id', userId)
    .order('segment_index', { ascending: true })

  if (segError) throw new Error(segError.message)

  const transcript = (segments ?? []).map((s: any) => String(s.text ?? '')).join('\n')
  const items = await extractActionItems(transcript)

  await db.from('meeting_action_items').delete().eq('meeting_id', meetingId).eq('user_id', userId)
  const { error } = await db.from('meeting_action_items').insert(items.map((item) => ({ ...item, meeting_id: meetingId, user_id: userId })))

  if (error) throw new Error(error.message)

  return items
}

const DEFAULT_FOLLOWUP_DURATION_MS = 30 * 60 * 1000 // 30 minutes

/**
 * Create follow-up calendar events from action items that have due dates.
 * Items without due_at are skipped (no calendar event needed).
 */
export async function createFollowUpEvents(
  supabase: any,
  userId: string,
  actionItems: ActionItem[],
): Promise<CommitResult[]> {
  const withDates = actionItems.filter((item) => item.due_at)
  const results: CommitResult[] = []

  for (const item of withDates) {
    const startTime = new Date(item.due_at!).toISOString()
    const endTime = new Date(new Date(item.due_at!).getTime() + DEFAULT_FOLLOWUP_DURATION_MS).toISOString()

    const result = await commitEvent(supabase, {
      userId,
      title: item.task,
      start_time: startTime,
      end_time: endTime,
      description: item.deliverable
        ? `Deliverable: ${item.deliverable}`
        : undefined,
      source: 'meeting',
      force: true, // don't block on conflicts for auto-created events
    })

    results.push(result)
  }

  return results
}
