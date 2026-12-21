import { describe, expect, it, vi } from 'vitest'
import { handleRecordingRequestAction, shouldAskAboutRecordingRequest, type CompanionRecordingRequest } from './companionRecordingRequest'

const NOW = Date.parse('2026-11-19T15:00:00Z')
const request: CompanionRecordingRequest = { id: 'req-1', title: 'Design review', requester: 'Warden', expiresAt: '2026-11-19T15:02:00Z' }
const idle = { enabled: true, isRecording: false, working: false, asked: new Set<string>(), canAsk: true, now: NOW }

function deps(overrides: Partial<Parameters<typeof handleRecordingRequestAction>[2]> = {}) {
  return {
    lookup: vi.fn((id: string) => (id === request.id ? request : undefined)),
    start: vi.fn(async (_input: { title: string }) => 'meeting-1' as unknown),
    report: vi.fn(async () => {}),
    forget: vi.fn(),
    now: () => NOW,
    ...overrides,
  }
}

describe('companion side of agent recording requests (CMP-REC-003)', () => {
  it('TC-CMP-REC-UI-01: asks once per live request, only while idle and connected', () => {
    expect(shouldAskAboutRecordingRequest(request, idle)).toBe(true)
    expect(shouldAskAboutRecordingRequest(request, { ...idle, asked: new Set(['req-1']) })).toBe(false)
    expect(shouldAskAboutRecordingRequest(request, { ...idle, isRecording: true })).toBe(false)
    expect(shouldAskAboutRecordingRequest(request, { ...idle, working: true })).toBe(false)
    expect(shouldAskAboutRecordingRequest(request, { ...idle, enabled: false })).toBe(false)
    expect(shouldAskAboutRecordingRequest(request, { ...idle, now: Date.parse(request.expiresAt) })).toBe(false)
    // An older desktop app without the consent hook never auto-records.
    expect(shouldAskAboutRecordingRequest(request, { ...idle, canAsk: false })).toBe(false)
    expect(shouldAskAboutRecordingRequest(null, idle)).toBe(false)
  })

  it('TC-CMP-REC-UI-02: consent required — a declined dialog reports declined and never starts recording', async () => {
    const d = deps()
    expect(await handleRecordingRequestAction('record-request-declined', 'req-1', d)).toBe(true)
    expect(d.start).not.toHaveBeenCalled()
    expect(d.report).toHaveBeenCalledWith('req-1', 'declined')
  })

  it('TC-CMP-REC-UI-03: Start records under the title the owner saw and reports started, or failed', async () => {
    const d = deps()
    await handleRecordingRequestAction('record-request-accepted', 'req-1', d)
    expect(d.start).toHaveBeenCalledWith({ title: 'Design review' })
    expect(d.report).toHaveBeenLastCalledWith('req-1', 'started')
    const none = deps({ start: vi.fn(async () => null) })
    await handleRecordingRequestAction('record-request-accepted', 'req-1', none)
    expect(none.report).toHaveBeenLastCalledWith('req-1', 'failed')
    const throws = deps({ start: vi.fn(async () => { throw new Error('mic') }) })
    await handleRecordingRequestAction('record-request-accepted', 'req-1', throws)
    expect(throws.report).toHaveBeenLastCalledWith('req-1', 'failed')
  })

  it('TC-CMP-REC-UI-04: never records an expired or unknown request, and ignores the tray\u2019s own actions', async () => {
    const late = deps({ now: () => Date.parse(request.expiresAt) + 1 })
    await handleRecordingRequestAction('record-request-accepted', 'req-1', late)
    const unknown = deps()
    await handleRecordingRequestAction('record-request-accepted', 'other', unknown)
    const tray = deps()
    for (const action of ['record', 'stop', 'speak', 'silence']) {
      expect(await handleRecordingRequestAction(action, 'req-1', tray)).toBe(false)
    }
    for (const d of [late, unknown, tray]) {
      expect(d.start).not.toHaveBeenCalled()
      expect(d.report).not.toHaveBeenCalled()
    }
  })

  it('TC-CMP-REC-UI-05: a dialog the desktop app could not show is asked again on the next poll', async () => {
    const d = deps()
    expect(await handleRecordingRequestAction('record-request-unavailable', 'req-1', d)).toBe(true)
    expect(d.forget).toHaveBeenCalledWith('req-1')
    expect(d.start).not.toHaveBeenCalled()
  })
})
