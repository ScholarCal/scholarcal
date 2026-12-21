import { callOpenAI } from './openai'
import { parseModelJson } from './modelJson'
import { scheduleMeetingStudyCards, type MeetingStudyCardJob } from '@/lib/study/meetingCards'
import { MEETING_SUMMARY_LAYOUT } from './summaryLayout'

export type StructuredSummary = {
  headline: string
  summary_markdown: string
  decisions: string[]
  risks: string[]
}

/**
 * MTG-010: one fixed layout for every recording. The prompt no longer asks the
 * model to classify the recording first, because that classification is what
 * switched an advising meeting to a layout with no Key Concepts.
 *
 * MTG-030: no follow-up email is written here. The AI draft was saved but no
 * screen ever showed it, and Draft/Send follow-up send the summary itself
 * (MTG-011), overwriting that field. Writing it only cost time and tokens.
 */
const SUMMARY_SYSTEM_PROMPT = `You are a meeting analyst. The transcript was recorded by the app user, who attended the meeting.

Produce a JSON object with these exact fields:
- "headline": one-line headline (max 120 chars) describing what the meeting was about
- "summary_markdown": a concise markdown summary written in your own words. Never paste transcript sentences verbatim.
${MEETING_SUMMARY_LAYOUT.promptInstructions()}
- "decisions": array of key decisions or commitments made (strings)
- "risks": array of risks or concerns raised (strings)

Respond ONLY with valid JSON, no markdown fences or extra text.`

const SUMMARY_LOGISTICS_PATTERN = /\b(audio|recording|re-?upload|posted|upload|working from home|bronchitis)\b/i
const SUMMARY_EXAMPLE_PATTERN = /\b(example|simplif|derive|solve|step|equation|table|map|group)\b/i

function extractSummaryLines(text: string): string[] {
  return text
    .split(/\n+/)
    .map((line) => line.replace(/^#+\s*/, '').replace(/^\s*[-*]\s*/, '').trim())
    .filter(Boolean)
}

function buildQuickCheckFromLine(line: string): string {
  const normalized = line.replace(/^[A-Za-z]+:\s*/, '').trim()
  return `How would you explain this point in your own words: ${normalized}?`
}

/**
 * Build a lecture-shaped summary straight from transcript lines.
 *
 * Only used when there is no model summary at all (no API key, transport
 * failure, unparseable reply). A model summary that uses different headings is
 * re-filed under the fixed layout from its own bullets (`SummaryLayout.conform`),
 * never replaced: replacing it with raw transcript lines is what turned a
 * career advising conversation into "Key Concepts" made of verbatim speech.
 */
function buildTranscriptFallbackMarkdown(transcript: string): string {
  const transcriptLines = extractSummaryLines(transcript)
  const contentLines = transcriptLines.filter((line) => !SUMMARY_LOGISTICS_PATTERN.test(line))
  const sourceLines = (contentLines.length > 0 ? contentLines : transcriptLines).slice(0, 12)
  const keyConcepts = sourceLines.slice(0, 4)
  const workedExamples = sourceLines.filter((line) => SUMMARY_EXAMPLE_PATTERN.test(line)).slice(0, 3)
  const quickCheckSeed = (workedExamples.length > 0 ? workedExamples : keyConcepts).slice(0, 3)

  const [keyConceptsHeading, workedExamplesHeading, quickChecksHeading] = MEETING_SUMMARY_LAYOUT.headings
  return [
    `## ${keyConceptsHeading}`,
    ...(keyConcepts.length > 0 ? keyConcepts.map((line) => `- ${line}`) : ['- No key concepts were identified in the transcript.']),
    '',
    `## ${workedExamplesHeading}`,
    ...(workedExamples.length > 0 ? workedExamples.map((line) => `- ${line}`) : ['- No worked examples were clearly captured in the transcript.']),
    '',
    `## ${quickChecksHeading}`,
    ...(quickCheckSeed.length > 0 ? quickCheckSeed.map((line) => `- ${buildQuickCheckFromLine(line)}`) : ['- What is the main concept introduced in this meeting?']),
  ].join('\n')
}

export function buildStructuredSummaryRegex(transcript: string): StructuredSummary {
  const lines = transcript.split('\n').map((x) => x.trim()).filter(Boolean)
  const decisions = lines.filter((line) => /decision:/i.test(line))
  const risks = lines.filter((line) => /risk:/i.test(line))

  return {
    headline: lines[0]?.slice(0, 120) ?? 'Meeting summary',
    summary_markdown: buildTranscriptFallbackMarkdown(transcript),
    decisions,
    risks,
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

export async function buildStructuredSummary(transcript: string): Promise<StructuredSummary> {
  const raw = await callOpenAI(SUMMARY_SYSTEM_PROMPT, transcript, { transcriptTask: { sharedTranscriptPrefix: true } })
  const parsed = parseModelJson(raw)
  if (raw && !parsed) {
    console.warn('[summary] Model reply was not parseable JSON; using transcript fallback', {
      category: 'invalid_json',
      contentLength: raw.length,
    })
  }
  if (parsed) {
    // MTG-010: the model's own bullets, re-filed under the fixed sections.
    const markdown = typeof parsed.summary_markdown === 'string'
      ? MEETING_SUMMARY_LAYOUT.conform(parsed.summary_markdown)
      : ''
    if (
      typeof parsed.headline === 'string' &&
      markdown.length > 0 &&
      isStringArray(parsed.decisions) &&
      isStringArray(parsed.risks)
    ) {
      return {
        headline: parsed.headline.trim().slice(0, 200),
        summary_markdown: markdown,
        decisions: parsed.decisions,
        risks: parsed.risks,
      }
    }
    console.warn('[summary] Model JSON missing required fields; using transcript fallback', {
      category: 'invalid_shape',
      keys: Object.keys(parsed).slice(0, 10),
    })
  }
  return buildStructuredSummaryRegex(transcript)
}

export async function processMeetingSummary({ db, meetingId, userId, style = 'briefing', studyCards }: {
  db: any
  meetingId: string
  userId: string
  style?: 'briefing' | 'detailed' | 'bullet'
  /**
   * STD-009: schedules the meeting's study cards once the summary is ready,
   * after the response (never awaited here). Defaults to the AI writer; null turns it off.
   */
  studyCards?: ((job: MeetingStudyCardJob) => void) | null
}) {
  const { data: meeting } = await db.from('meeting_sessions').select('id,title,metadata,started_at').eq('id', meetingId).eq('user_id', userId).maybeSingle()
  if (!meeting) throw new Error('Meeting not found')

  const { data: segments, error: segError } = await db
    .from('meeting_transcript_segments')
    .select('text')
    .eq('meeting_id', meetingId)
    .eq('user_id', userId)
    .order('segment_index', { ascending: true })

  if (segError) throw new Error(segError.message)

  const transcript = (segments ?? []).map((s: any) => String(s.text ?? '')).filter(Boolean).join('\n')
  if (!transcript.trim()) {
    console.warn('[summary] No transcript segments found — marking summary as failed', { meetingId })
    await db.from('meeting_sessions').update({ summary_status: 'failed' }).eq('id', meetingId).eq('user_id', userId)
    return
  }

  const summary = await buildStructuredSummary(transcript)
  const { error } = await db.from('meeting_summaries').upsert({
    meeting_id: meetingId,
    user_id: userId,
    style,
    ...summary,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'meeting_id' })

  if (error) {
    await db.from('meeting_sessions').update({ summary_status: 'failed' }).eq('id', meetingId).eq('user_id', userId)
    throw new Error(error.message)
  }

  await db.from('meeting_sessions').update({ summary_status: 'ready' }).eq('id', meetingId).eq('user_id', userId)

  // STD-009: short study cards and a topic, best effort; never fails the summary.
  const schedule = studyCards === undefined ? scheduleMeetingStudyCards : studyCards
  schedule?.({ meetingId, userId, transcript })
}
