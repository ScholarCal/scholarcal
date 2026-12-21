import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentJobHeadline, isAgentJobId } from './agentJobs'
import { approvalTapFromLink } from './approvals'
import { deepLinkFromPushData, parseDeepLink } from './deepLinks'

const JOB = '33333333-3333-4333-8333-000000000001'
const APPROVAL = '5a4980e6-708f-44bf-9e60-7d3dcd34196f'

describe('DEV-041 a job push opens its result', () => {
  it('TC-DEV-041-M-01: the push\'s deep link opens the job sheet, from a tap or a cold start', () => {
    expect(parseDeepLink(`scholarcal://agent-jobs/${JOB}`)).toEqual({ tab: 'assistant', action: 'agent-job', entityId: JOB })
    expect(deepLinkFromPushData({ data: { kind: 'device_job', deep_link: `scholarcal://agent-jobs/${JOB}` } })).toEqual({ tab: 'assistant', action: 'agent-job', entityId: JOB })
    // Only the app's own scheme and a real id.
    expect(parseDeepLink(`https://scholarcal.com/agent-jobs/${JOB}`)?.action).toBeUndefined()
    expect(parseDeepLink('scholarcal://agent-jobs/not-an-id')).toBeNull()
    expect(isAgentJobId(JOB)).toBe(true)
  })

  it('TC-DEV-041-M-02: the sheet says who did it, where, and how it ended', () => {
    const to = { device_id: 'd', name: 'RXLA_PC_1' }
    expect(agentJobHeadline({ runtime: 'codex', to, status: 'answered' })).toBe('Codex on RXLA_PC_1 finished')
    expect(agentJobHeadline({ runtime: 'claude-code', to, status: 'failed' })).toBe('Claude Code on RXLA_PC_1 failed')
    expect(agentJobHeadline({ runtime: null, to, status: 'expired' })).toBe('Your agent on RXLA_PC_1 timed out')
  })

  it('TC-DEV-041-M-03: the app wires the link to the sheet and reads the owner-only route', () => {
    const app = readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8')
    expect(app).toMatch(/if \(next\.action === 'agent-job'\) \{ if \(next\.entityId\) setAgentJobId\(next\.entityId\); return \}/)
    expect(app).toContain('<AgentJobSheet id={agentJobId}')
    const jobs = readFileSync(path.resolve(__dirname, 'agentJobs.ts'), 'utf8')
    expect(jobs).toContain('`/api/devices/messages/${encodeURIComponent(id)}`')
  })
})

describe('DEV-043 the Live Activity buttons open the request, never answer it', () => {
  it('TC-DEV-043-M-01: a link gives the request and no decision, whatever it says', () => {
    expect(approvalTapFromLink(`scholarcal://approvals/${APPROVAL}?choice=approve`)).toEqual({ id: APPROVAL, decision: null })
    expect(approvalTapFromLink(`scholarcal://approvals/${APPROVAL}?choice=decline&decision=approve`)).toEqual({ id: APPROVAL, decision: null })
    expect(approvalTapFromLink(`https://scholarcal.com/approvals/${APPROVAL}`)).toBeNull()
    expect(approvalTapFromLink('scholarcal://approvals/nope')).toBeNull()
  })

  it('TC-DEV-043-M-02: links and cold starts reach the approval sheet; answering ends the activity; the buttons come first', () => {
    const native = readFileSync(path.resolve(__dirname, 'native.ts'), 'utf8')
    expect(native).toMatch(/const approval = approvalTapFromLink\(url\)\s+if \(approval\) \{ holdApprovalTap\(approval\); window\.dispatchEvent\(new Event\(APPROVAL_TAP_EVENT\)\); return \}/)
    expect(native).toMatch(/const approval = approvalTapFromLink\(launch\.url\)\s+if \(approval\) holdApprovalTap\(approval\)/)
    const prompt = readFileSync(path.resolve(__dirname, '../components/ApprovalPrompt.tsx'), 'utf8')
    expect(prompt).toMatch(/await answerApproval\(apiJson, id, decision, platform\(\)\)\s+void endApprovalActivity\(id\)/)
    expect(prompt.indexOf('approval-actions')).toBeLessThan(prompt.indexOf('approval-detail'))
    const live = readFileSync(path.resolve(__dirname, 'liveCountdown.ts'), 'utf8')
    expect(live).toMatch(/activity\.endEvent\(\{ id: `approval-\$\{approvalId\}` \}\)/)
    expect(live).toMatch(/if \(result\.action === 'end'\) \{\s+remember\(null\)\s+void activity\.setEvent\(\{ keepApprovals: true \}\)/)
  })
})

it('IOS-022 reads the entire alert even without a deep link, retaining reminder details', async () => {
  const { pushDetail } = await import('./deepLinks')
  const text = 'line\n'.repeat(500)
  expect(pushDetail({ body: text }).body).toBe(text)
  expect(pushDetail({ title: 'Due', body: 'Today', data: { data: { description: text } } }).body).toBe('Today\n\n' + text)
  expect(readFileSync('mobile/src/lib/native.ts', 'utf8')).toContain('pushDetail(notification)')
})

it('IOS-022 retains full reply links and renders proposal text beyond the summary', async () => {
  const { replyText } = await import('../../../lib/devices/replyText')
  expect(replyText('**Done** [report](https://example.com)')).toContain('Done report (https://example.com)')
  expect(readFileSync('mobile/src/components/ProposalCard.tsx', 'utf8')).toContain("['message', 'description', 'reason']")
})
