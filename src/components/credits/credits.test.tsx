import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { CreditsContext, CreditHint, CreditPill, type Usage } from './Credits'
import { CreditsPanel } from './CreditsPanel'

const usage = {
  balance: 40, grant: 90, remaining: 39, reset: '2027-01-01T00:00:00Z', unlimited: false, live: true,
  rates: {
    ai_scheduling: { price: 17, unit: 'request' },
    meeting_transcription: { price: 11, unit: 'started_audio_minute' },
    youtube_summary: { price: 13, unit: 'video_up_to_30_min' },
    connected_agent_change: { price: 5, unit: 'change' },
  },
  holds: [{ quoted_max_credits: 11 }],
  activity: [{ id: 'one', kind: 'ai_scheduling', origin: 'connected_agent', label: 'Calendar bot',
    status: 'settled', credits: 17, time: '2026-12-14T12:00:00Z' }],
  keys: [{ id: 'abc', label: 'Calendar bot', prefix: 'sc-abc', spent: 17, held: 11, cap: 90, active: true }],
} as const
function render(data: Usage | null) {
  return renderToStaticMarkup(<CreditsContext.Provider value={{ data, refresh: () => {} }}>
    <CreditPill /><CreditHint kind="ai_scheduling" /><CreditHint kind="meeting_transcription" />
    <CreditHint kind="youtube_summary" /><CreditsPanel />
  </CreditsContext.Provider>)
}
it('CRD-013 hides controls, deep-links enabled accounts and distinguishes dev from live', () => {
  expect(render(null)).toBe('')
  expect(render(usage)).toContain('/settings?tab=credits')
  const dev = render({ ...usage, unlimited: true, live: false })
  expect(dev).toContain('Unlimited')
  expect(dev).not.toContain('≈')
  expect(dev).not.toContain('Resets')
  expect(render({ ...usage, unlimited: true })).toContain('≈ 17 credits')
})
it('CRD-014 renders effective prices, grant, holds, attribution and editable caps', () => {
  const html = render(usage)
  for (const text of ['≈ 17 credits', '≈ 11 credits/min', '≈ 13 credits/video', 'Jan 1', '39', '90',
    'Calendar bot', 'Agent', 'Edit cap', 'on hold', '5 credits']) expect(html).toContain(text)
})
it('CRD-015 never offers edits for inactive or unprovisioned keys', () => {
  const key = usage.keys[0]
  expect(render({ ...usage, keys: [{ ...key, active: false }] })).not.toContain('Edit cap')
  expect(render({ ...usage, keys: [{ ...key, cap: null }] })).toContain('Spending disabled')
  expect(render({ ...usage, keys: [{ ...key, cap: 0 }] })).toContain('Edit cap')
})
it('CRD-013..014 wires the shared controls into the app and every billable entry point', () => {
  const source = (path: string) => readFileSync(path, 'utf8')
  expect(source('app/ClientLayout.tsx')).toContain('<CreditsProvider')
  expect(source('src/components/Sidebar.tsx')).toContain('<CreditPill')
  expect(source('src/components/settings/SettingsPage.tsx')).toContain('<CreditsPanel')
  const chat = source('src/components/chat/AIChat.tsx')
  expect(chat).toContain('kind="ai_scheduling"')
  expect(chat).toContain('kind="meeting_transcription"')
  const meetings = source('app/(app)/meetings/page.tsx')
  expect(meetings).toContain('kind="meeting_transcription"')
  expect(meetings).toContain('kind="youtube_summary"')
  expect(source('src/components/videos/VideoSummaryPanel.tsx').match(/kind="youtube_summary"/g)).toHaveLength(2)
})
