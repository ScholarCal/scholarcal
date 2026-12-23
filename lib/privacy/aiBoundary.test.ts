import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({ readAiDataConsent: vi.fn() }))
const after = vi.hoisted(() => vi.fn())
const drainQueue = vi.hoisted(() => vi.fn())
vi.mock('@/lib/privacy/aiConsentStore', () => store)
vi.mock('next/server', async (original) => ({ ...(await original<object>()), after }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/knowledge/embeddings', () => ({ createEmbeddingProvider: () => ({ model: 'm', embed: vi.fn() }) }))
vi.mock('@/lib/knowledge/indexer', () => ({ KnowledgeIndexer: class { drainQueue = drainQueue } }))
vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: async () => ({ user: { id: 'u1' }, supabase: {}, authMode: 'bearer' }),
}))

import { refreshKnowledgeIndexInBackground } from '@/lib/knowledge/hooks'
import { queryMemory, storeMemory } from '@/lib/memory/rag'
import { knowledgeSearchGate } from '@/lib/billing/knowledgeSearchGate'
import { executeAllowedContract } from '@/lib/automations/contractExecutor'
import { processMeetingArtifacts } from '@/lib/meetings/process'
import { scheduleMeetingStudyCards } from '@/lib/study/meetingCards'
import { createMeetingFromTranscript } from '@/lib/meetings/youtubeSummary'

const fetchMock = vi.fn()

/** A Supabase stand-in that accepts any chain and records updates. */
function anyDb(row: unknown = null) {
  const updates: unknown[] = []
  const chain: any = new Proxy(() => undefined, {
    get: (_target, key) => {
      if (key === 'then') return (resolve: (value: unknown) => void) => resolve({ data: Array.isArray(row) ? row : [], error: null })
      if (key === 'maybeSingle' || key === 'single') return async () => ({ data: row, error: null })
      if (key === 'update') return (value: unknown) => { updates.push(value); return chain }
      return () => chain
    },
  })
  return { db: chain, updates }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('OPENAI_API_KEY', 'test-key')
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  store.readAiDataConsent.mockResolvedValue('declined')
})

describe('a declined account sends nothing to AI companies (SEC-018)', () => {
  it('TC-SEC-018-05: background indexing, memory, automations and study cards stop', async () => {
    refreshKnowledgeIndexInBackground({ userId: 'u1' })
    await after.mock.calls[0][0]()
    expect(drainQueue).not.toHaveBeenCalled()

    const { db } = anyDb({ id: 'm1' })
    await storeMemory(db, 'u1', 'I prefer mornings', 'preference')
    await queryMemory(db, 'u1', 'when do I like to study')
    await expect(executeAllowedContract(db, 'email.draft', 'u1', { to: ['a@example.com'], intent: 'Hi' }, 'k')).rejects.toThrow(/AI features are off/)

    const model = { name: null, write: vi.fn(async () => null) }
    let run: () => Promise<void> = async () => undefined
    scheduleMeetingStudyCards({ meetingId: 'm1', userId: 'u1', transcript: 'words' }, { createDb: () => db, model, schedule: (task) => { run = task } })
    await run()
    expect(model.write).not.toHaveBeenCalled()

    await expect(createMeetingFromTranscript({ db, userId: 'u1', title: 't', sourceMeta: {}, transcript: 'words.' })).rejects.toThrow(/AI features are off/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('TC-SEC-018-06: a meeting that ends after a no is completed without AI work or an endless spinner', async () => {
    const { db, updates } = anyDb({ id: 'm1', usage_reservation_id: 'r1' })
    const result = await processMeetingArtifacts({ db, meetingId: 'm1', userId: 'u1' })
    expect(result.outcome).toBe('processed')
    expect(updates).toEqual(expect.arrayContaining([{ summary_status: 'failed' }, { recommendations_status: 'failed' }, { status: 'completed' }]))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('TC-SEC-018-07: search answers with the AI setting before any plan offer', async () => {
    const response = await knowledgeSearchGate('u1', new Request('https://scholarcal.test/api'))
    expect(response?.status).toBe(403)
    expect(await response?.json()).toMatchObject({ code: 'AI_PERMISSION_REQUIRED' })
  })

  it.each([
    ['voice/transcribe', () => import('@/app/api/voice/transcribe/route')],
    ['voice/speak', () => import('@/app/api/voice/speak/route')],
    ['assistant/attachments', () => import('@/app/api/assistant/attachments/route')],
    ['meetings/transcribe-token', () => import('@/app/api/meetings/transcribe-token/route')],
  ])('TC-SEC-018-08: POST /api/%s is refused', async (_name, load) => {
    const { POST } = await load()
    const response = await (POST as (request: Request) => Promise<Response>)(new Request('https://scholarcal.test/api', { method: 'POST' }))
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'AI_PERMISSION_REQUIRED' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

/**
 * Every server file that talks to an AI company, and where its owner's choice
 * is checked. A new file here fails until someone decides that for it.
 */
const CHECKED_BY: Record<string, string> = {
  'app/api/assistant/schedule/route.ts': 'app/api/assistant/schedule/route.ts',
  'app/api/voice/transcribe/route.ts': 'app/api/voice/transcribe/route.ts',
  'app/api/voice/speak/route.ts': 'app/api/voice/speak/route.ts',
  'app/api/meetings/transcribe-token/route.ts': 'app/api/meetings/transcribe-token/route.ts',
  'lib/assistant/attachmentExtraction.ts': 'app/api/assistant/attachments/route.ts',
  'lib/assistant/webLookup.ts': 'app/api/assistant/schedule/route.ts',
  'lib/scheduleImport/parseScheduleSources.ts': 'lib/scheduleImport/service.ts',
  'lib/automations/contractExecutor.ts': 'lib/automations/contractExecutor.ts',
  'lib/agent/rankers/llmSlotRanker.ts': 'lib/agent/proposalRanking.ts',
  'lib/agent/rankers/anthropicTransport.ts': 'lib/agent/proposalRanking.ts',
  'lib/knowledge/embeddings.ts': 'lib/knowledge/hooks.ts',
  'lib/memory/rag.ts': 'lib/memory/rag.ts',
  'lib/meetings/openai.ts': 'lib/meetings/process.ts',
  'lib/meetings/transcribe.ts': 'app/api/meetings/[meetingId]/audio/route.ts',
  'lib/meetings/transcript/sources.ts': 'app/api/meetings/youtube/summary/route.ts',
  'lib/voice/stt.ts': 'app/api/voice/transcribe/route.ts',
  'lib/support/service.ts': 'app/api/support/route.ts',
  'lib/marketing/agent.ts': 'lib/marketing/agent.ts',
  'app/api/chat/public/route.ts': 'lib/marketing/agent.ts',
}
/** Product search: only the question, never account data. The website chat checks before it searches. */
const NO_ACCOUNT_DATA = new Set(['lib/marketing/product.ts'])

function serverFiles(dir: string): string[] {
  return readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) return serverFiles(path)
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : []
  })
}

describe('every AI call site is covered (SEC-018)', () => {
  const calls = /process\.env\.(OPENAI_API_KEY|ANTHROPIC_API_KEY|SUPADATA_API_KEY)|@elevenlabs\/|@anthropic-ai\/|getElevenLabsConfig\(\)/

  it('TC-SEC-018-09: each file that reaches an AI company names the check that covers it', () => {
    const uncovered = [...serverFiles('app'), ...serverFiles('lib')]
      .filter((path) => calls.test(readFileSync(join(process.cwd(), path), 'utf8')))
      .filter((path) => !CHECKED_BY[path] && !NO_ACCOUNT_DATA.has(path))
    expect(uncovered).toEqual([])
    for (const check of new Set(Object.values(CHECKED_BY))) {
      expect(readFileSync(join(process.cwd(), check), 'utf8'), check).toMatch(/aiPermissionGate\(|isAiAllowed\(|assertAiAllowed\(/)
    }
  })

  it('TC-SEC-018-10: the remaining AI routes check before they read the request', () => {
    for (const path of [
      'app/api/meetings/start/route.ts',
      'app/api/meetings/[meetingId]/ask/route.ts',
      'app/api/meetings/[meetingId]/insights/route.ts',
      'app/api/meetings/[meetingId]/process/route.ts',
      'app/api/meetings/youtube/playlist/summary/route.ts',
      'app/api/public/v1/youtube/summary/route.ts',
      'app/api/schedules/upload/route.ts',
    ]) {
      const source = readFileSync(join(process.cwd(), path), 'utf8')
      const post = source.slice(source.indexOf('export async function POST'))
      const body = post.search(/request\.(json|formData)\(/)
      expect(post.indexOf('aiPermissionGate('), path).toBeGreaterThan(0)
      expect(post.indexOf('aiPermissionGate('), path).toBeLessThan(body)
    }
  })
})
