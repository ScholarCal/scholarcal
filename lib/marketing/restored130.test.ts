import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WORLD_SECTIONS } from '../../src/components/marketing/world/worldConfig'

// SEO-008: PR #130 removed live marketing copy the owner never asked to remove.
// Every line below was restored next to the copy #130 added. Do not delete any
// of them unless the owner names that exact line for removal.
const RESTORED: Record<string, string[]> = {
  'app/(marketing)/download/page.tsx': [
    'Use ScholarCal on the web',
    'aria-label="Install the ScholarCal Chrome extension from the Chrome Web Store (opens in a new tab)"',
  ],
  'app/(marketing)/page.tsx': [
    'ScholarCal — Your Personal AI Scheduling Agent',
    'ScholarCal is a personal AI agent that manages your calendar, drafts and cleans emails, and helps you schedule what matters.',
    'Why ScholarCal?',
    'Auto-Build Study Plans',
    'Import Canvas deadlines and let AI generate study blocks that fit around your existing schedule.',
    'Draft & Clean Email Replies',
    'Generate polished replies, clean up rough drafts, and send scheduling responses in your tone.',
    'Unified Multi-Calendar View',
    'See personal, school, and team events together from Google, Microsoft, Canvas, and iCal feeds.',
    'Secure by Default',
    'OAuth-based linking, encryption in transit and at rest, and access switched off the moment you disconnect.',
    'AI That Asks First',
    'The assistant proposes, you confirm. No event is written without your approval.',
    'Real-Time Sync',
    'Changes from Google, Microsoft, and Canvas sync automatically on a 15-minute cycle.',
    'Ready to delegate your schedule to ScholarCal?',
    'Join early users using ScholarCal to plan faster and communicate better.',
  ],
  'app/(marketing)/product/page.tsx': [
    'Built for everyone',
    'Turn Canvas deadlines into study blocks. See assignments, exams, and personal events in one view.',
    'title="Professionals"',
    'Meetings, follow-up emails, and recordings in one place — while you keep working out of Outlook or Google.',
    'title="Teams"',
    'Shared calendars, Teams meeting links, and scheduling across time zones — all without leaving ScholarCal.',
    'title="Families"',
    'One source of truth for household schedules. Shared calendars keep everyone on the same page.',
    'title="Developers"',
    'Build agentic workflows via the API, MCP server, and SDK. Automate scheduling, sync pipelines, and calendar-driven automation.',
  ],
  'app/(marketing)/world/page.tsx': [
    'The ScholarCal World — Fly Through an Agent-Run Calendar',
  ],
  'app/layout.tsx': [
    'The smartest calendar on the block — one calm place for every calendar, commitment, and agent.',
    'The smartest calendar on the block. ScholarCal is the calendar you and your AI agent both use.',
  ],
  'src/components/marketing/world/BringYourAgent.tsx': [
    'Already have an agent?',
    'Bring your own.',
    'ScholarCal is a backend for agent communication, not a walled garden.',
    'agent you already use a private, revocable way to plan and schedule on your behalf.',
    'the setup prompt.',
    'it into your agent.',
    'only the access it needs.',
    'MCP or REST',
    'A hosted MCP server at /api/mcp, plus a documented REST API and OpenAPI spec.',
    'Scoped, revocable keys',
    'Issue a key with read-only or write access, and revoke it from Settings at any time.',
    'Any compatible agent',
    'Claude, ChatGPT, Codex, OpenClaw, or your own. It runs on the subscription you already pay for — no OpenAI or Anthropic key needed.',
    '<Link href="/scholarcal">Set up your agent</Link>',
    '<Link href="/docs/agent-skills">Read the skill docs</Link>',
  ],
  'src/components/marketing/world/SetupRail.tsx': [
    'Settings → Agents. Create an invite, send it to someone, and your two agents can negotiate meetings on your behalf — without either side seeing the other’s calendar.',
    'Say it in plain language — a week of study blocks, a haircut, a flight. ScholarCal reads your existing schedule, finds the open time, and lays out the whole plan with real times.',
    '{step.more}',
  ],
}

// The copy #130 added must stay too: restoring is additive.
const KEPT: Record<string, string[]> = {
  'app/(marketing)/page.tsx': ['Give your agent a calendar.', 'Your week in one calendar', 'Plan your next week'],
  'app/(marketing)/product/page.tsx': ['Two ways in'],
  'app/(marketing)/world/page.tsx': ['The calendar you and your AI agent both use.'],
  'app/layout.tsx': ['ScholarCal is the calendar you and your AI agent both use.'],
  'src/components/marketing/world/BringYourAgent.tsx': ['Let your agents find a time.', '<AgentCapabilities />', 'Explore A2A'],
  'src/components/marketing/world/SetupRail.tsx': ['In Settings → Agents, invite a contact to pair.', 'Try “Find two hours to study before Friday’s exam.”'],
}

const read = (path: string) => readFileSync(path, 'utf8')

describe('SEO-008 marketing copy removed by #130 is restored', () => {
  it.each(Object.entries(RESTORED))('%s carries every restored line', (file, lines) => {
    const src = read(file)
    for (const line of lines) expect(src, line).toContain(line)
  })

  it.each(Object.entries(KEPT))('%s keeps the copy #130 added', (file, lines) => {
    const src = read(file)
    for (const line of lines) expect(src, line).toContain(line)
  })

  it('shows the earlier final World scene copy beside “Give your agent a calendar.”', () => {
    const last = WORLD_SECTIONS.at(-1)
    expect(last?.title).toBe('Give your agent a calendar.')
    expect(last?.more).toEqual({
      title: 'Give your calendar an agent.',
      body: 'Free for individuals. For teams and companies, we fork and tune ScholarCal into a private scheduling agent built around how you actually work.',
    })
    expect(read('public/vendor/scroll-world/scrub-engine.js')).toContain('esc(s.more.title)')
    expect(read('app/(marketing)/world/page.tsx')).toContain('s.more.body')
  })

  it('keeps both home titles and descriptions in the served metadata', async () => {
    const { metadata } = await import('../../app/(marketing)/page')
    expect(String(metadata.title)).toContain('ScholarCal — Your Personal AI Scheduling Agent')
    expect(String(metadata.title)).toContain('Give your agent a calendar.')
    expect(metadata.description).toContain('ScholarCal is a personal AI agent that manages your calendar')
    expect(metadata.description).toContain('ScholarCal is the calendar you and your AI agent both use.')
  })
})
