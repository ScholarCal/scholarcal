export const starters = [
  'What is ScholarCal?',
  'For students',
  'For developers & agents (A2A, MCP)',
  'Pricing & plans',
  'Compare to Google Calendar',
  'Teams & enterprise',
  'Help with my account',
]
export const smallTalk = (s: string) => /^(hi|hello|hey|thanks|thank you)[!. ]*$/i.test(s.trim())
export const actions = {
  start: { label: 'Start free', href: '/auth/signin' },
  plans: { label: 'View pricing', href: '/pricing' },
  enterprise: { label: 'Book an enterprise call', href: '/enterprise' },
  agents: { label: 'Explore agent tools', href: '/docs/agent-skills' },
  settings: { label: 'Open integrations', href: '/settings?tab=integrations' },
  reconnect: {
    label: 'Confirm Google reconnect',
    href: '/api/integrations/google/connect?return_to=%2Fsettings%3Ftab%3Dintegrations',
  },
  account: { label: 'Account settings', href: '/settings?tab=general' },
  plus: { label: 'Confirm Plus monthly checkout', href: 'pro_monthly' },
  pro: { label: 'Confirm Pro monthly checkout', href: 'max_monthly' },
}
export function actionFor(text: string) {
  if (/enterprise|business|teams|organization/i.test(text)) return actions.enterprise
  if (/pric|plans|cost/i.test(text)) return actions.plans
  if (/mcp|agent|developer|a2a/i.test(text)) return actions.agents
  if (/account|sync|connect/i.test(text)) return actions.settings
  return actions.start
}
export type Entry = {
  role: 'agent' | 'visitor'
  text: string
  links?: string[]
  action?: { label: string; href: string }
  at?: string
}
export type View = { messages: Entry[]; pending: boolean; signedIn: boolean; ticket?: string }
