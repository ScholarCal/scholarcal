import { PLAN_CATALOG } from '@/lib/billing/planCatalog'
import { actionFor, actions, starters, type Entry } from './shared'

// MKT-006. Prepared from the public pages each answer links to, so a starter
// never needs a search or a model call. Prices come from the live catalog.
const planLines = () =>
  Object.values(PLAN_CATALOG)
    .map(
      (p) =>
        `${p.name} is $${p.monthlyPrice} a month${
          p.annualPrice ? ` or $${p.annualPrice} a year` : ''
        }, with ${p.weekly.aiSchedulingCalls} AI scheduling requests and ${
          p.weekly.meetings
        } meeting recordings a week.`,
    )
    .join('\n')

const answers: Record<string, () => Pick<Entry, 'text' | 'links'>> = {
  'What is ScholarCal?': () => ({
    text: 'ScholarCal is a calendar with a personal AI scheduling agent. It puts Canvas, Google and Outlook in one view, plans study time around your week, and keeps notes and meeting summaries beside your schedule. You can use the built-in agent or connect your own.',
    links: ['/', '/product'],
  }),
  'For students': () => ({
    text: 'See Canvas assignments, exams and classes next to everything else in your week. Ask for study sessions before a deadline and ScholarCal finds open times. You can also upload a syllabus, record a lecture for a transcript and summary, and keep notes with math formatting.',
    links: ['/product', '/help'],
  }),
  'For developers & agents (A2A, MCP)': () => ({
    text: 'Connect the agent you already use through the hosted MCP server or the REST API. You choose whether it can only read your schedule or also make changes, and you can revoke access at any time. Over A2A, paired agents settle a meeting time without either side reading the other’s calendar.',
    links: ['/agents', '/docs/api'],
  }),
  'Pricing & plans': () => ({
    text: planLines(),
    links: ['/pricing'],
  }),
  'Compare to Google Calendar': () => ({
    text: 'You don’t have to choose: ScholarCal syncs both ways with Google Calendar. It adds Canvas deadlines and Outlook in the same view, study plans that fit around your events, notes and lecture summaries, and scheduling between your agent and a contact’s agent.',
    links: ['/integrations', '/product'],
  }),
  'Teams & enterprise': () => ({
    text: 'Teams get shared calendars, Microsoft Teams meeting links and scheduling across time zones. For a business, we can build a private version of ScholarCal around your workflows and your brand. Book a 30-minute call to talk it through.',
    links: ['/enterprise'],
  }),
  'Help with my account': () => ({
    text: 'The Help Center covers connecting Canvas, importing a schedule, missing events, notifications and billing. Your profile, connections and plan are in Settings. If something isn’t working, describe it here and we’ll look into it.',
    links: ['/help'],
  }),
}

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/what['’]?s\b/g, 'what is')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
const byQuestion = new Map(starters.map((s) => [normalize(s), s]))

/** The prepared answer for a starter, tapped or typed, or null for any other question. */
export function starterAnswer(question: string, signedIn: boolean): Entry | null {
  const starter = byQuestion.get(normalize(question))
  if (!starter) return null
  const action =
    starter !== 'Help with my account' ? actionFor(starter) : signedIn ? actions.account : actions.start
  return { role: 'agent', ...answers[starter](), action }
}
