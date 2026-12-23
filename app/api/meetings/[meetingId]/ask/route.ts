import { NextResponse } from 'next/server'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { createClient } from '@/lib/supabase/server'
import { callOpenAI } from '@/lib/meetings/openai'
import { persistQuestionAnswer } from '@/lib/meetings/lectureNotes'

export const dynamic = 'force-dynamic'

// Model-backed; see the audio route for why the default 10s is not enough.
export const maxDuration = 60

const FALLBACK_ASK_SYSTEM_PROMPT = `You are ScholarCal, an AI tutor integrated into a meeting transcription tool. Answer questions about the meeting transcript provided.

Rules:
- Give direct answers. Never start with meta-phrases like "Great question!", "Sure!", "Let me explain...", "Of course!", etc.
- Start with the solution or answer immediately.
- Use LaTeX for math: inline $...$ and display $$...$$.
- For technical problems, provide step-by-step breakdowns.
- Use markdown formatting (bold, lists, code blocks).
- Comment every line in code examples.
- For multiple choice questions: state the answer first, then explain why.
- Keep responses concise and relevant to the transcript context.
- If the transcript does not contain enough information to answer, say so briefly.`

let cachedAskPrompt: string | null = null
async function getAskSystemPrompt(): Promise<string> {
  if (cachedAskPrompt) return cachedAskPrompt

  try {
    const promptPath = path.join(process.cwd(), 'lib/meetings/prompts/default.md')
    const loaded = await readFile(promptPath, 'utf8')
    cachedAskPrompt = loaded.trim() || FALLBACK_ASK_SYSTEM_PROMPT
    return cachedAskPrompt
  } catch {
    return FALLBACK_ASK_SYSTEM_PROMPT
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> },
) {
  try {
    const { meetingId } = await params
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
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

    const body = await request.json().catch(() => ({})) as { question?: string; transcript_text?: string; transcript_ms?: unknown }
    const question = body.question?.trim()
    const transcript = body.transcript_text?.trim()

    if (!question) {
      return NextResponse.json({ error: 'question is required' }, { status: 400 })
    }

    if (!transcript) {
      return NextResponse.json({ error: 'transcript_text is required' }, { status: 400 })
    }

    const userContent = `Transcript:\n${transcript}\n\nQuestion: ${question}`
    const systemPrompt = await getAskSystemPrompt()
    const answer = await callOpenAI(systemPrompt, userContent)

    if (!answer) {
      return NextResponse.json({ answer: 'AI is currently unavailable. Please try again later.' })
    }

    // MTG-028: the answer is kept with the question in the meeting's notes.
    const saved = await persistQuestionAnswer(db, {
      meetingId, userId: user.id, question, answer, transcriptMs: body.transcript_ms,
    })
    if (saved.error) console.warn('[ask] could not save the answer', { meetingId, error: saved.error })

    return NextResponse.json({ answer })
  } catch (error) {
    console.error('[ask] Unexpected error', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to answer question' },
      { status: 500 },
    )
  }
}
