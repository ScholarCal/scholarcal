import { NextResponse } from 'next/server'
import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { filtersAdminQuestions, insightFocus, isInsightMode } from '@/lib/meetings/insightModes'
import { parseModelJson } from '@/lib/meetings/modelJson'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { callOpenAI } from '@/lib/meetings/openai'
import { persistLiveInsights, rowsFromInsights } from '@/lib/meetings/lectureNotes'

export const dynamic = 'force-dynamic'

// Model-backed; see the audio route for why the default 10s is not enough.
export const maxDuration = 60

const FALLBACK_INSIGHTS_SYSTEM_PROMPT = `You are a meeting analyst. Given a transcript excerpt, extract structured insights.`

const INSIGHTS_JSON_SUFFIX = `
You MUST output ONLY valid JSON (no prose, no markdown fences) with this exact shape:
{
  "topics": ["string"],
  "action_items": ["string"],
  "questions": ["string"]
}
Constraints:
- topics: key discussion themes (max 5)
- action_items: concrete tasks or follow-ups mentioned (max 5)
- questions: transcript-grounded study questions or open questions raised but not answered (max 5)
- avoid institutional or admin questions about deadlines, grades, registrar policy, posting lectures, or audio logistics
- if a category has no entries, return []
Return JSON only.`

const ADMIN_QUESTION_CONSTRAINT =
  '- avoid institutional or admin questions about deadlines, grades, registrar policy, posting lectures, or audio logistics\n'

let cachedInsightsPrompt: string | null = null
async function getInsightsSystemPrompt(): Promise<string> {
  if (cachedInsightsPrompt) return cachedInsightsPrompt

  try {
    const promptPath = path.join(process.cwd(), 'lib/meetings/prompts/enterprise.md')
    const loaded = await readFile(promptPath, 'utf8')
    const templatePrompt = loaded.trim() || FALLBACK_INSIGHTS_SYSTEM_PROMPT
    cachedInsightsPrompt = `${templatePrompt}\n\n${INSIGHTS_JSON_SUFFIX}`
    return cachedInsightsPrompt
  } catch {
    return `${FALLBACK_INSIGHTS_SYSTEM_PROMPT}\n\n${INSIGHTS_JSON_SUFFIX}`
  }
}

type InsightsResult = {
  topics: string[]
  action_items: string[]
  questions: string[]
}

const EMPTY_INSIGHTS: InsightsResult = { topics: [], action_items: [], questions: [] }

const QUESTION_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'be',
  'do',
  'for',
  'how',
  'in',
  'is',
  'of',
  'on',
  'or',
  'the',
  'to',
  'what',
  'when',
  'where',
  'which',
  'why',
  'with',
])

const BANNED_QUESTION_PATTERNS = [
  /\bregistrar\b/i,
  /\bdeadline\b/i,
  /\bdue date\b/i,
  /\bgrade(?:s|d|ing)?\b/i,
  /\bgrading appeal\b/i,
  /\battendance policy\b/i,
  /\bsyllabus\b/i,
  /\boffice hours\b/i,
  /\bfinancial aid\b/i,
  /\btuition\b/i,
  /\bwhen will .*?(?:be )?(?:posted|uploaded|re-?uploaded)\b/i,
  /\bwill .*?(?:be )?(?:posted|uploaded|re-?uploaded)\b/i,
  /\baudio\b/i,
  /\bre-?upload\b/i,
]

function sanitizeList(items: unknown, maxItems = 5): string[] {
  if (!Array.isArray(items)) return []

  const output: string[] = []
  for (const item of items) {
    if (typeof item !== 'string') continue
    const cleaned = item.replace(/^\s*[-*]\s*/, '').replace(/^\s*\d+\.\s*/, '').trim()
    if (!cleaned) continue
    if (output.some((existing) => existing.toLowerCase() === cleaned.toLowerCase())) continue
    output.push(cleaned)
    if (output.length >= maxItems) break
  }

  return output
}

function normalizeQuestionText(value: string): string {
  return value
    .replace(/^\s*[-*]\s*/, '')
    .replace(/^\s*\d+\.\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenizeText(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/\bk-?\s*map\b/g, 'karnaugh map')
    .replace(/\bkmap\b/g, 'karnaugh map')
    .split(/[^a-z0-9]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 1 && !QUESTION_STOPWORDS.has(token))
}

function canonicalQuestion(value: string): string {
  return [...new Set(tokenizeText(value))].sort().join(' ')
}

function areNearDuplicateQuestions(a: string, b: string): boolean {
  const canonicalA = canonicalQuestion(a)
  const canonicalB = canonicalQuestion(b)
  if (!canonicalA || !canonicalB) return false
  if (canonicalA === canonicalB) return true
  if (canonicalA.includes(canonicalB) || canonicalB.includes(canonicalA)) return true

  const tokensA = new Set(canonicalA.split(' ').filter(Boolean))
  const tokensB = new Set(canonicalB.split(' ').filter(Boolean))
  let overlap = 0
  for (const token of tokensA) {
    if (tokensB.has(token)) overlap += 1
  }
  const union = new Set([...tokensA, ...tokensB]).size
  return union > 0 && overlap / union >= 0.72
}

function isTranscriptGrounded(question: string, transcript: string): boolean {
  const transcriptTokens = new Set(tokenizeText(transcript))
  const questionTokens = tokenizeText(question)
  const overlap = questionTokens.filter((token) => transcriptTokens.has(token)).length
  if (overlap >= 2) return true
  return questionTokens.length > 0 && overlap === questionTokens.length
}

function sanitizeQuestions(items: unknown, transcript: string, filterAcademicAdmin: boolean): string[] {
  if (!Array.isArray(items)) return []

  const questions: string[] = []

  for (const item of items) {
    if (typeof item !== 'string') continue
    let cleaned = normalizeQuestionText(item)
    if (!cleaned) continue
    if (!cleaned.endsWith('?') && /^(how|what|why|which|when|where|does|do|can|could|would|is|are|should|explain|describe)\b/i.test(cleaned)) {
      cleaned = `${cleaned}?`
    }
    if (filterAcademicAdmin && BANNED_QUESTION_PATTERNS.some((pattern) => pattern.test(cleaned))) continue
    if (!isTranscriptGrounded(cleaned, transcript)) continue
    if (questions.some((existing) => areNearDuplicateQuestions(existing, cleaned))) continue
    questions.push(cleaned)
    if (questions.length >= 5) break
  }

  return questions
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> },
) {
  try {
    const { meetingId } = await params
    // Bearer as well as cookies (MTG-026): the Chrome extension and the iPhone
    // app carry a token, and a cookie-only check answered them 401, so neither
    // could ever show topics or questions.
    const auth = await authenticateRequest(request)
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { supabase, user } = auth
    const aiDenied = await aiPermissionGate(user.id)
    if (aiDenied) return aiDenied

    const db = supabase as any
    const { data: meeting, error: meetingError } = await db
      .from('meeting_sessions')
      .select('id')
      .eq('id', meetingId)
      .eq('user_id', user.id)
      .maybeSingle()

    if (meetingError) return NextResponse.json({ error: meetingError.message }, { status: 500 })
    if (!meeting) return NextResponse.json({ error: 'Meeting not found' }, { status: 404 })

    const body = await request.json().catch(() => ({})) as { transcript_text?: string; mode?: unknown; transcript_ms?: unknown }
    const mode = body?.mode ?? 'meeting'
    if (!isInsightMode(mode)) return NextResponse.json({ error: 'Unknown insight mode' }, { status: 400 })
    const transcript = typeof body?.transcript_text === 'string' ? body.transcript_text.trim() : ''

    if (!transcript) {
      return NextResponse.json({ success: true, insights: EMPTY_INSIGHTS })
    }

    const basePrompt = await getInsightsSystemPrompt()
    const filterAdmin = filtersAdminQuestions(mode)
    const systemPrompt = (filterAdmin ? basePrompt : basePrompt.replace(ADMIN_QUESTION_CONSTRAINT, '')) +
      "\nFocus for this excerpt: " + insightFocus[mode]
    const raw = await callOpenAI(systemPrompt, transcript)

    if (!raw) {
      return NextResponse.json({ success: true, insights: EMPTY_INSIGHTS })
    }

    let insights: InsightsResult
    const parsed = parseModelJson(raw) as any
    if (parsed) {
      insights = {
        topics: sanitizeList(parsed.topics),
        action_items: sanitizeList(parsed.action_items),
        questions: sanitizeQuestions(parsed.questions, transcript, filterAdmin),
      }
    } else {
      console.warn('[insights] Failed to parse OpenAI response as JSON', {
        category: 'invalid_json',
        contentLength: raw.length,
      })
      insights = EMPTY_INSIGHTS
    }

    // MTG-028: keep what was shown, deduplicated, with the transcript time.
    // Best-effort: a storage failure never hides the live insights.
    const persisted = await persistLiveInsights(db, rowsFromInsights({
      meetingId,
      userId: user.id,
      insights,
      transcriptMs: body?.transcript_ms,
    }))
    if (persisted.error) console.warn('[insights] could not save live insights', { meetingId, error: persisted.error })

    return NextResponse.json({ success: true, insights })
  } catch (error) {
    console.error('[insights] Unexpected error', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to generate insights' },
      { status: 500 },
    )
  }
}
