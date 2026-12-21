import { readFileSync } from 'node:fs'
import vm from 'node:vm'

import { describe, expect, it, vi } from 'vitest'

const recorderSource = readFileSync(new URL('./recorder.js', import.meta.url), 'utf8')
const MEETING_ID = '123e4567-e89b-42d3-a456-426614174000'

type HarnessOptions = {
  MediaRecorderImpl?: any
  sendMessage?: (message: any) => Promise<any>
  setTimeoutImpl?: (callback: () => void, delay?: number) => any
  clearTimeoutImpl?: (handle?: any) => void
  setIntervalImpl?: (callback: () => void, delay?: number) => any
  clearIntervalImpl?: (handle?: any) => void
  connect?: () => any
  mediaDevices?: Record<string, any>
  AudioContextImpl?: any
  upgrade?: {
    clear?: (container: any) => void
    normalize?: (value: any, fallbackFeature?: string) => any
    render?: (container: any, value: any, fallbackFeature?: string) => boolean
  }
}

function element(overrides: Record<string, unknown> = {}) {
  const classes = new Set<string>()
  return {
    addEventListener: vi.fn(),
    checked: false,
    classList: {
      toggle: (name: string, force?: boolean) => {
        if (force === false) classes.delete(name)
        else classes.add(name)
      },
    },
    dataset: {},
    disabled: false,
    textContent: '',
    value: '',
    ...overrides,
  }
}

class FakeMediaRecorder {
  static isTypeSupported() {
    return true
  }

  state = 'inactive'
  mimeType: string
  private listeners = new Map<string, Array<(event: any) => void>>()

  constructor(_stream: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType || 'audio/webm'
  }

  addEventListener(type: string, listener: (event: any) => void) {
    const listeners = this.listeners.get(type) || []
    listeners.push(listener)
    this.listeners.set(type, listeners)
  }

  start() {
    this.state = 'recording'
  }

  pause() {
    this.state = 'paused'
  }

  resume() {
    this.state = 'recording'
  }

  stop() {
    this.state = 'inactive'
    this.emit('dataavailable', {
      data: new Blob(['recorded lecture audio'], { type: this.mimeType }),
    })
    this.emit('stop', {})
  }

  private emit(type: string, event: any) {
    for (const listener of this.listeners.get(type) || []) listener(event)
  }
}

function createHarness(options: HarnessOptions = {}) {
  const track = { stop: vi.fn() }
  const stream = {
    getAudioTracks: () => [track],
    getTracks: () => [track],
  }
  const elements: Record<string, any> = {
    'record-error': element(),
    'record-upgrade': element({ replaceChildren: vi.fn() }),
    'record-pause': element(),
    'record-start': element(),
    'record-status': element(),
    'record-stop': element(),
    'record-system-audio': element({ checked: false }),
    'record-timer': element(),
    'record-title': element({ value: 'Test lecture' }),
  }
  const lifecycleMessages: any[] = []
  const ports: Array<{ disconnect: () => void; postMessage: (message: any) => void }> = []
  const makePort = () => {
    const listeners: Array<() => void> = []
    const port = {
      onDisconnect: { addListener: vi.fn((listener: () => void) => listeners.push(listener)) },
      postMessage: vi.fn((message: any) => lifecycleMessages.push(message)),
      disconnect: () => listeners.forEach((listener) => listener()),
    }
    ports.push(port)
    return port
  }
  const connect = vi.fn(options.connect || makePort)
  const defaultSendMessage = vi.fn(async (message: any) => {
    if (message.type === 'API_FETCH' && message.path === '/api/meetings/start') {
      return { status: 200, data: { success: true, data: { meeting_id: MEETING_ID } } }
    }
    return { status: 200, data: { success: true } }
  })
  const sendMessage = vi.fn(options.sendMessage || defaultSendMessage)
  const windowObject: Record<string, any> = { addEventListener: vi.fn() }
  const context = vm.createContext({
    ArrayBuffer,
    Blob,
    Date,
    Error,
    MediaRecorder: options.MediaRecorderImpl || FakeMediaRecorder,
    Promise,
    ScholarCalUpgrade: options.upgrade,
    String,
    Uint8Array,
    btoa: (binary: string) => Buffer.from(binary, 'binary').toString('base64'),
    chrome: {
      runtime: {
        connect,
        sendMessage,
      },
    },
    clearInterval: options.clearIntervalImpl || clearInterval,
    clearTimeout: options.clearTimeoutImpl || clearTimeout,
    console,
    document: { getElementById: (id: string) => elements[id] || null },
    navigator: { mediaDevices: { getUserMedia: vi.fn(async () => stream), ...options.mediaDevices } },
    AudioContext: options.AudioContextImpl,
    setInterval: options.setIntervalImpl || setInterval,
    setTimeout: options.setTimeoutImpl || setTimeout,
    window: windowObject,
  })
  vm.runInContext(recorderSource, context)

  return {
    elements,
    lifecycleMessages,
    recorder: windowObject.ScholarCalRecorder as {
      init: () => void
      startRecording: () => Promise<void>
      stopRecording: () => Promise<void>
    },
    sendMessage,
    track,
    ports,
    connect,
  }
}

describe('extension side-panel recorder lifecycle', () => {
  it('TC-EXT-R1: starts without a separate recording-consent checkbox', async () => {
    const harness = createHarness()
    await harness.recorder.startRecording()
    expect(harness.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      path: '/api/meetings/start',
      body: expect.objectContaining({ consent: { user_confirmed_recording: true, disclaimer_version: 'extension-consent-v2' } }),
    }))
    await harness.recorder.stopRecording()
  })

  it('keeps failed segments for Retry stop instead of finalizing a partial transcript', async () => {
    let offline = true
    const harness = createHarness({
      setTimeoutImpl: (callback, delay) => { if (delay !== 60000) queueMicrotask(callback); return 1 },
      clearTimeoutImpl: () => {},
      sendMessage: async message => {
        if (message.path === '/api/meetings/start') return { status: 200, data: { data: { meeting_id: MEETING_ID } } }
        if (message.type === 'UPLOAD_MEETING_AUDIO' && offline) return { status: 503, data: { error: 'Offline' } }
        return { status: 200, data: {} }
      },
    })
    await harness.recorder.startRecording()
    await harness.recorder.stopRecording()
    expect(harness.track.stop).toHaveBeenCalled()
    expect(harness.elements['record-stop'].disabled).toBe(false)
    expect(harness.sendMessage.mock.calls.some(([m]) => m.path?.endsWith('/process'))).toBe(false)
    const first = harness.sendMessage.mock.calls.find(([m]) => m.type === 'UPLOAD_MEETING_AUDIO')![0]
    offline = false
    await harness.recorder.stopRecording()
    const uploads = harness.sendMessage.mock.calls.filter(([m]) => m.type === 'UPLOAD_MEETING_AUDIO')
    expect(uploads.at(-1)![0].audioBase64).toBe(first.audioBase64)
    expect(uploads.at(-1)![0].segmentIndex).toBe(first.segmentIndex)
    expect(harness.elements['record-stop'].disabled).toBe(true)
  })

  it('resumes after pause races with a minute rotation', async () => {
    type Listener = (event: any) => void
    class DeferredStopMediaRecorder {
      static instances: DeferredStopMediaRecorder[] = []
      static isTypeSupported() {
        return true
      }

      state = 'inactive'
      mimeType: string
      stopCalled = false
      private listeners = new Map<string, Listener[]>()

      constructor(_stream: unknown, options?: { mimeType?: string }) {
        this.mimeType = options?.mimeType || 'audio/webm'
        DeferredStopMediaRecorder.instances.push(this)
      }

      addEventListener(type: string, listener: Listener) {
        const listeners = this.listeners.get(type) || []
        listeners.push(listener)
        this.listeners.set(type, listeners)
      }

      start() {
        this.state = 'recording'
      }

      pause() {
        this.state = 'paused'
      }

      resume() {
        this.state = 'recording'
      }

      stop() {
        this.state = 'inactive'
        this.stopCalled = true
      }

      finishStop() {
        this.emit('dataavailable', {
          data: new Blob(['recorded lecture audio'], { type: this.mimeType }),
        })
        this.emit('stop', {})
      }

      private emit(type: string, event: any) {
        for (const listener of this.listeners.get(type) || []) listener(event)
      }
    }

    const timeouts: Array<{
      callback: () => void
      cancelled: boolean
      delay: number
    }> = []
    const harness = createHarness({
      MediaRecorderImpl: DeferredStopMediaRecorder,
      setTimeoutImpl: (callback, delay = 0) => {
        const handle = { callback, cancelled: false, delay }
        timeouts.push(handle)
        return handle
      },
      clearTimeoutImpl: (handle) => {
        if (handle) handle.cancelled = true
      },
    })
    harness.recorder.init()
    await harness.recorder.startRecording()

    const firstRecorder = DeferredStopMediaRecorder.instances[0]
    const rotationTimer = timeouts.find((timer) => timer.delay === 60_000 && !timer.cancelled)
    const pauseHandler = harness.elements['record-pause'].addEventListener.mock.calls
      .find(([eventName]: [string]) => eventName === 'click')?.[1]
    expect(firstRecorder?.state).toBe('recording')
    expect(rotationTimer).toBeDefined()
    expect(pauseHandler).toBeTypeOf('function')

    // The timer queues rotation, then Pause runs before the promise chain
    // detaches the current recorder. Its delayed stop event keeps the recorder
    // null while the user presses Resume.
    rotationTimer?.callback()
    pauseHandler()
    expect(firstRecorder.state).toBe('paused')
    expect(harness.elements['record-pause'].textContent).toBe('Resume')
    for (let turn = 0; turn < 5 && !firstRecorder.stopCalled; turn += 1) {
      await Promise.resolve()
    }
    expect(firstRecorder.stopCalled).toBe(true)

    pauseHandler()
    expect(harness.elements['record-pause'].textContent).toBe('Pause')
    firstRecorder.finishStop()
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()

    expect(DeferredStopMediaRecorder.instances).toHaveLength(2)
    const resumedRecorder = DeferredStopMediaRecorder.instances[1]
    expect(resumedRecorder.state).toBe('recording')

    const stopPromise = harness.recorder.stopRecording()
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
    expect(resumedRecorder.stopCalled).toBe(true)
    resumedRecorder.finishStop()
    await stopPromise
  })

  it('releases capture tracks before waiting for the final upload', async () => {
    let resolveUploadStarted: (() => void) | undefined
    let resolveUpload: ((value: any) => void) | undefined
    const uploadStarted = new Promise<void>((resolve) => { resolveUploadStarted = resolve })
    const uploadResponse = new Promise((resolve) => { resolveUpload = resolve })
    const sendMessage = async (message: any) => {
      if (message.type === 'API_FETCH' && message.path === '/api/meetings/start') {
        return { status: 200, data: { success: true, data: { meeting_id: MEETING_ID } } }
      }
      if (message.type === 'UPLOAD_MEETING_AUDIO') {
        resolveUploadStarted?.()
        return uploadResponse
      }
      return { status: 200, data: { success: true } }
    }
    const harness = createHarness({ sendMessage })

    await harness.recorder.startRecording()
    const stopPromise = harness.recorder.stopRecording()
    await uploadStarted

    expect(harness.track.stop).toHaveBeenCalledOnce()
    expect(harness.sendMessage.mock.calls.some(([message]) => (
      message.type === 'API_FETCH' && message.path.endsWith('/stop')
    ))).toBe(false)

    resolveUpload?.({ status: 200, data: { success: true } })
    await stopPromise

    expect(harness.lifecycleMessages.map((message) => message.type)).toEqual([
      'SESSION_STARTED',
      'SESSION_STOPPED',
      'SESSION_FINISHED',
    ])
  })

  it('finalizes through the stop route without uploading fake media after a rotation', async () => {
    type Listener = (event: any) => void
    class RotationMediaRecorder {
      static instances: RotationMediaRecorder[] = []
      static isTypeSupported() {
        return true
      }

      state = 'inactive'
      mimeType: string
      private listeners = new Map<string, Listener[]>()
      private readonly emitsAudio: boolean

      constructor(_stream: unknown, options?: { mimeType?: string }) {
        this.mimeType = options?.mimeType || 'audio/webm'
        this.emitsAudio = RotationMediaRecorder.instances.length === 0
        RotationMediaRecorder.instances.push(this)
      }

      addEventListener(type: string, listener: Listener) {
        const listeners = this.listeners.get(type) || []
        listeners.push(listener)
        this.listeners.set(type, listeners)
      }

      start() {
        this.state = 'recording'
      }

      pause() {
        this.state = 'paused'
      }

      resume() {
        this.state = 'recording'
      }

      stop() {
        this.state = 'inactive'
        if (this.emitsAudio) {
          this.emit('dataavailable', {
            data: new Blob(['a complete rotated audio container'], { type: this.mimeType }),
          })
        }
        this.emit('stop', {})
      }

      private emit(type: string, event: any) {
        for (const listener of this.listeners.get(type) || []) listener(event)
      }
    }

    const timeouts: Array<{ callback: () => void; delay: number; cancelled: boolean }> = []
    const harness = createHarness({
      MediaRecorderImpl: RotationMediaRecorder,
      setTimeoutImpl: (callback, delay = 0) => {
        const handle = { callback, delay, cancelled: false }
        timeouts.push(handle)
        return handle
      },
      clearTimeoutImpl: (handle) => {
        if (handle) handle.cancelled = true
      },
    })

    await harness.recorder.startRecording()
    const rotationTimer = timeouts.find((timer) => timer.delay === 60_000 && !timer.cancelled)
    expect(rotationTimer).toBeDefined()
    rotationTimer?.callback()
    for (let turn = 0; turn < 10 && RotationMediaRecorder.instances.length < 2; turn += 1) {
      await Promise.resolve()
    }
    expect(RotationMediaRecorder.instances).toHaveLength(2)

    await harness.recorder.stopRecording()

    const uploads = harness.sendMessage.mock.calls
      .map(([message]) => message)
      .filter((message) => message.type === 'UPLOAD_MEETING_AUDIO')
    expect(uploads).toHaveLength(1)
    expect(uploads[0]).toMatchObject({ segmentIndex: 0, completed: false })
    expect(Buffer.from(uploads[0].audioBase64, 'base64').byteLength).toBeGreaterThan(1)

    const stopRequest = harness.sendMessage.mock.calls
      .map(([message]) => message)
      .find((message) => message.type === 'API_FETCH' && message.path.endsWith('/stop'))
    expect(stopRequest?.body).toMatchObject({
      finalize: true,
      client_will_process: true,
    })
  })

  it('stops a server session when recorder startup fails after creation', async () => {
    function BrokenMediaRecorder() {
      throw new Error('Recorder construction failed')
    }
    BrokenMediaRecorder.isTypeSupported = () => true
    const harness = createHarness({ MediaRecorderImpl: BrokenMediaRecorder })

    await harness.recorder.startRecording()

    const cleanupRequest = harness.sendMessage.mock.calls
      .map(([message]) => message)
      .find((message) => message.type === 'API_FETCH' && message.path.endsWith('/stop'))
    expect(cleanupRequest?.body).toMatchObject({
      finalize: false,
      generate_summary: false,
      generate_recommendations: false,
      client_will_process: true,
    })
    expect(harness.track.stop).toHaveBeenCalledOnce()
    expect(harness.lifecycleMessages.map((message) => message.type)).toEqual([
      'SESSION_STARTED',
      'SESSION_FINISHED',
    ])
    expect(harness.elements['record-start'].disabled).toBe(false)
    expect(harness.elements['record-stop'].disabled).toBe(true)
    expect(harness.elements['record-error'].textContent).toContain('Recorder construction failed')
  })

  it('shows a contextual upgrade card when the weekly meeting limit is reached', async () => {
    const limitResponse = {
      status: 429,
      data: {
        error: 'Weekly usage limit reached',
        code: 'USAGE_LIMIT_REACHED',
        feature: 'meetings_recorded',
        tier: 'free',
        limit: 1,
        used: 1,
        remaining: 0,
        resetAt: '2026-07-20T00:00:00.000Z',
      },
    }
    const render = vi.fn(() => true)
    const harness = createHarness({
      sendMessage: async (message) => (
        message.type === 'API_FETCH' && message.path === '/api/meetings/start'
          ? limitResponse
          : { status: 200, data: { success: true } }
      ),
      upgrade: {
        clear: vi.fn(),
        normalize: vi.fn((value) => (
          value?.data?.code === 'USAGE_LIMIT_REACHED' ? value.data : null
        )),
        render,
      },
    })

    await harness.recorder.startRecording()

    expect(render).toHaveBeenCalledWith(
      harness.elements['record-upgrade'],
      limitResponse,
      'meetings_recorded',
    )
    expect(harness.elements['record-status'].textContent).toBe('Weekly recording limit reached')
    expect(harness.elements['record-error'].textContent).toBe('')
    expect(harness.track.stop).toHaveBeenCalledOnce()
  })

  it('TC-EXT-R7: keeps recording and re-registers when the background service worker restarts (MTG-023)', async () => {
    const harness = createHarness()
    await harness.recorder.startRecording()
    expect(harness.ports).toHaveLength(1)

    // Chrome terminated the idle service worker, which drops the port.
    harness.ports[0].disconnect()

    expect(harness.connect).toHaveBeenCalledTimes(2)
    expect(harness.lifecycleMessages.filter((message) => message.type === 'SESSION_STARTED'))
      .toEqual([
        { type: 'SESSION_STARTED', meetingId: MEETING_ID },
        { type: 'SESSION_STARTED', meetingId: MEETING_ID },
      ])
    expect(harness.track.stop).not.toHaveBeenCalled()
    expect(harness.elements['record-status'].textContent).toBe('Recording microphone')
    expect(harness.elements['record-pause'].disabled).toBe(false)

    await harness.recorder.stopRecording()
    expect(harness.sendMessage.mock.calls.some(([message]) => message.path === `/api/meetings/${MEETING_ID}/process`)).toBe(true)
    expect(harness.elements['record-status'].textContent).toBe('Saved to ScholarCal meetings')
  })

  it('TC-EXT-R8: pings the background on the port while a session is registered (MTG-023)', async () => {
    const intervals: Array<{ callback: () => void; delay?: number; cleared: boolean }> = []
    const harness = createHarness({
      setIntervalImpl: (callback, delay) => { const handle = { callback, delay, cleared: false }; intervals.push(handle); return handle },
      clearIntervalImpl: (handle) => { if (handle) handle.cleared = true },
    })
    await harness.recorder.startRecording()
    const heartbeat = intervals.find((handle) => handle.delay === 20000 && !handle.cleared)
    expect(heartbeat).toBeDefined()
    heartbeat!.callback()
    expect(harness.lifecycleMessages.at(-1)).toEqual({ type: 'HEARTBEAT', meetingId: MEETING_ID })

    await harness.recorder.stopRecording()
    expect(heartbeat!.cleared).toBe(true)
  })

  it('TC-EXT-R9: releases capture only when the extension itself is gone', async () => {
    let calls = 0
    const ports: any[] = []
    const harness = createHarness({
      connect: () => {
        calls += 1
        if (calls > 1) throw new Error('Extension context invalidated.')
        const listeners: Array<() => void> = []
        const port = {
          onDisconnect: { addListener: (listener: () => void) => listeners.push(listener) },
          postMessage: () => {},
          disconnect: () => listeners.forEach((listener) => listener()),
        }
        ports.push(port)
        return port
      },
    })
    await harness.recorder.startRecording()
    ports[0].disconnect()
    expect(harness.track.stop).toHaveBeenCalled()
    expect(harness.elements['record-status'].textContent).toBe('Recording stopped because the extension was reloaded')
  })

  it('TC-EXT-R10: falls back to the microphone when the tab-audio mix cannot run (MTG-024)', async () => {
    const displayTrack = { stop: vi.fn() }
    const display = {
      getAudioTracks: () => [displayTrack],
      getVideoTracks: () => [],
      getTracks: () => [displayTrack],
    }
    class SuspendedAudioContext {
      state = 'suspended'
      resume() { return new Promise(() => {}) }
      close() { return Promise.resolve() }
    }
    const harness = createHarness({
      AudioContextImpl: SuspendedAudioContext,
      mediaDevices: { getDisplayMedia: vi.fn(async () => display) },
      setTimeoutImpl: (callback, delay) => { if (delay === 1500) queueMicrotask(callback); return 1 },
      clearTimeoutImpl: () => {},
    })
    harness.elements['record-system-audio'].checked = true
    await harness.recorder.startRecording()
    expect(displayTrack.stop).toHaveBeenCalled()
    expect(harness.elements['record-status'].textContent).toBe('Recording microphone')
    expect(harness.elements['record-error'].textContent).toContain('only the microphone')
  })
})
