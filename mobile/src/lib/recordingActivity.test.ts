import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const setRecording = vi.hoisted(() => vi.fn(async (_input: unknown) => ({ shown: true })))
const platform = vi.hoisted(() => ({ value: 'ios' }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => platform.value },
  registerPlugin: () => ({ setRecording }),
}))

import { parseDeepLink } from './deepLinks'
import { recordingActivityInput, syncRecordingActivity } from './recordingActivity'

const read = (path: string) => readFileSync(join(__dirname, path), 'utf8')
const session = { meetingId: 'm1', startedAtMs: 1_000_000 }

describe('IOS-011 recording Live Activity', () => {
  beforeEach(() => { setRecording.mockClear(); platform.value = 'ios' })

  it('TC-IOS-REC-01: a running recording shows a live timer from its start', () => {
    expect(recordingActivityInput(session, false)).toEqual({ meetingId: 'm1', startedAt: 1_000_000, needsAttention: false })
  })

  it('TC-IOS-REC-02: a failed upload freezes the timer and asks for attention', () => {
    expect(recordingActivityInput(session, true, 1_000_000 + 125_900)).toEqual({
      meetingId: 'm1', startedAt: 1_000_000, needsAttention: true, frozenSeconds: 125,
    })
    expect(recordingActivityInput(session, true, 999_000)?.frozenSeconds).toBe(0)
  })

  it('TC-IOS-REC-08: a backgrounded or locked app shows paused with a frozen timer, never a running one', () => {
    expect(recordingActivityInput(session, false, 1_000_000 + 61_000, true)).toEqual({
      meetingId: 'm1', startedAt: 1_000_000, needsAttention: false, paused: true, frozenSeconds: 61,
    })
    // An unsaved recording outranks paused, and returning to the app resumes the live timer.
    expect(recordingActivityInput(session, true, 1_000_000 + 61_000, true)).toMatchObject({ needsAttention: true })
    expect(recordingActivityInput(session, true, 1_000_000 + 61_000, true)?.paused).toBeUndefined()
    expect(recordingActivityInput(session, false, 1_000_000 + 90_000, false)).toEqual({ meetingId: 'm1', startedAt: 1_000_000, needsAttention: false })
    expect(read('../hooks/useMeetingRecorder.ts')).toContain("document.addEventListener('visibilitychange', onVisibility)")
  })

  it('TC-IOS-REC-09: the unsaved length is taken when the save failed, not when the app is next shown', () => {
    const failedAt = 1_000_000 + 300_000
    // The hook passes the failure time on every later sync, however much time has passed.
    expect(recordingActivityInput(session, true, failedAt, true)?.frozenSeconds).toBe(300)
    expect(recordingActivityInput(session, true, failedAt, false)?.frozenSeconds).toBe(300)
    const hook = read('../hooks/useMeetingRecorder.ts')
    expect(hook).toContain('else if (failedAtRef.current === null) failedAtRef.current = Date.now()')
    expect(hook).toContain('if (!finishFailed) failedAtRef.current = null')
  })

  it('TC-IOS-REC-03: no session, or a malformed one, ends the activity', () => {
    expect(recordingActivityInput(null, false)).toBeNull()
    expect(recordingActivityInput({ meetingId: '', startedAtMs: 1 }, false)).toBeNull()
    expect(recordingActivityInput({ meetingId: 'm1', startedAtMs: Number.NaN }, false)).toBeNull()
  })

  it('TC-IOS-REC-04: sync passes the state to the native plugin and null ends it', async () => {
    expect(await syncRecordingActivity(recordingActivityInput(session, false))).toBe(true)
    expect(setRecording).toHaveBeenLastCalledWith({ meetingId: 'm1', startedAt: 1_000_000, needsAttention: false })
    await syncRecordingActivity(null)
    expect(setRecording).toHaveBeenLastCalledWith({})
  })

  it('TC-IOS-REC-05: it is iOS only and a native failure never reaches the recorder', async () => {
    platform.value = 'android'
    expect(await syncRecordingActivity(recordingActivityInput(session, false))).toBe(false)
    expect(setRecording).not.toHaveBeenCalled()
    platform.value = 'ios'
    setRecording.mockRejectedValueOnce(new Error('not implemented'))
    await expect(syncRecordingActivity(recordingActivityInput(session, false))).resolves.toBe(false)
  })

  it('TC-IOS-REC-06: tapping the island opens Meetings and never starts or stops a recording', () => {
    expect(parseDeepLink('scholarcal://recording')).toEqual({ tab: 'meetings' })
    expect(parseDeepLink('https://scholarcal.com/recording')).toBeNull()
  })

  it('TC-IOS-REC-07: the recorder drives the activity, and the Swift side matches the contract', () => {
    expect(read('../hooks/useMeetingRecorder.ts')).toMatch(/syncRecordingActivity\(recordingActivityInput\(session, finishFailed, failedAtRef\.current \?\? Date\.now\(\), hidden\)\)/)
    const plugin = read('../../../ios/App/App/NextEventPlugin.swift')
    expect(plugin).toContain('CAPPluginMethod(name: "setRecording"')
    for (const key of ['meetingId', 'startedAt', 'needsAttention', 'paused', 'frozenSeconds']) expect(plugin).toContain(`"${key}"`)
    const attributes = read('../../../ios/App/NextEvent/RecordingAttributes.swift')
    expect(attributes).toContain('scholarcal://recording')
    // Privacy: the activity state holds times only, never a title or transcript.
    expect(attributes).not.toMatch(/var (title|transcript)/i)
    expect(read('../../../ios/App/NextEvent/ScholarCalControls.swift')).toContain('RecordingActivityWidget()')
    const project = read('../../../ios/App/App.xcodeproj/project.pbxproj')
    expect(project.match(/RecordingAttributes\.swift in Sources \*\/,/g)).toHaveLength(2)
    expect(project.match(/RecordingActivityWidget\.swift in Sources \*\/,/g)).toHaveLength(1)
  })
})
