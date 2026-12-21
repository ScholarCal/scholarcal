import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  handleWorkspaceMessage,
  registerRecorderLifecycle,
  workspaceApiTestUtils,
} from './workspace-api.js'

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function dependencies(overrides: Record<string, unknown> = {}) {
  return {
    apiFetch: vi.fn(async () => jsonResponse({})),
    fetchAndCacheEvents: vi.fn(async () => []),
    broadcastMessage: vi.fn(),
    chromeApi: {
      storage: {
        session: {
          set: vi.fn(async () => {}),
          get: vi.fn(async () => ({})),
          remove: vi.fn(async () => {}),
        },
      },
      sidePanel: { open: vi.fn(async () => {}) },
      tabs: { create: vi.fn(async () => {}) },
    },
    scholarCalBase: 'https://scholarcal.com',
    ...overrides,
  }
}

describe('extension workspace background API', () => {
  beforeEach(() => vi.clearAllMocks())

  it('allows only strict ScholarCal app-relative paths', () => {
    expect(workspaceApiTestUtils.safeAppPath('/meetings?view=lecture')).toBe('/meetings?view=lecture')
    expect(workspaceApiTestUtils.safeAppPath('/notes?id=note-1')).toBe('/notes?id=note-1')
    expect(workspaceApiTestUtils.safeAppPath('/study/session/one')).toBe('/study/session/one')
    expect(workspaceApiTestUtils.safeAppPath('/settings?tab=integrations')).toBe('/settings?tab=integrations')
    expect(workspaceApiTestUtils.safeAppPath('/contacts')).toBe('/contacts')
    expect(workspaceApiTestUtils.safeAppPath('/help#canvas')).toBe('/help#canvas')
    expect(workspaceApiTestUtils.safeAppPath('//evil.example/meetings')).toBeNull()
    expect(workspaceApiTestUtils.safeAppPath('https://evil.example/meetings')).toBeNull()
    expect(workspaceApiTestUtils.safeAppPath('/auth/extension-callback')).toBeNull()
    expect(workspaceApiTestUtils.safeAppPath('/pricing?source=extension')).toBeNull()
    expect(workspaceApiTestUtils.safeAppPath('/meetings/../../auth')).toBeNull()
  })

  it('builds only the exact first-party pricing route for known gated features', async () => {
    for (const [feature, attributionFeature] of Object.entries({
      ai_scheduling: 'ai_scheduling',
      notes_created: 'notes_created',
      meetings_recorded: 'meetings_recorded',
      meetings_transcription: 'meeting_transcription_minutes',
    })) {
      expect(workspaceApiTestUtils.upgradePath(feature)).toBe(
        `/pricing?source=extension&feature=${attributionFeature}`,
      )
    }
    expect(workspaceApiTestUtils.upgradePath('notes_created&next=https://evil.example')).toBeNull()
    expect(workspaceApiTestUtils.upgradePath('../auth')).toBeNull()

    const deps = dependencies()
    const result = await handleWorkspaceMessage(
      { type: 'OPEN_UPGRADE_PAGE', feature: 'notes_created' },
      {},
      deps as any,
    )
    expect(result).toEqual({ handled: true, value: { success: true } })
    expect((deps.chromeApi as any).tabs.create).toHaveBeenCalledWith({
      url: 'https://scholarcal.com/pricing?source=extension&feature=notes_created',
    })
  })

  it('rejects arbitrary upgrade navigation without opening a tab', async () => {
    const deps = dependencies()
    const result = await handleWorkspaceMessage(
      { type: 'OPEN_UPGRADE_PAGE', feature: 'https://evil.example' },
      {},
      deps as any,
    )
    expect(result).toEqual({
      handled: true,
      value: { error: 'Upgrade feature is not allowed' },
    })
    expect((deps.chromeApi as any).tabs.create).not.toHaveBeenCalled()
  })

  it('preserves typed quota responses and gives untyped 429s a retry message', async () => {
    const typed = {
      error: 'Weekly usage limit reached',
      code: 'USAGE_LIMIT_REACHED',
      feature: 'ai_scheduling',
      tier: 'free',
      limit: 10,
      used: 10,
      remaining: 0,
      resetAt: '2026-07-20T00:00:00.000Z',
    }
    await expect(workspaceApiTestUtils.responsePayload(jsonResponse(typed, 429))).resolves.toEqual({
      status: 429,
      data: typed,
    })
    await expect(workspaceApiTestUtils.responsePayload(jsonResponse({}, 429))).resolves.toEqual({
      status: 429,
      data: { error: 'ScholarCal received too many requests. Wait a moment, then try again.' },
    })
  })

  it('loads notes through the authenticated workspace proxy', async () => {
    const apiFetch = vi.fn(async () => jsonResponse({ notes: [{ id: 'note-1', title: 'Calculus' }] }))
    const deps = dependencies({ apiFetch })

    const result = await handleWorkspaceMessage({ type: 'GET_NOTES_WORKSPACE' }, {}, deps as any)

    expect(result).toEqual({
      handled: true,
      value: { status: 200, data: { notes: [{ id: 'note-1', title: 'Calculus' }] } },
    })
    expect(apiFetch).toHaveBeenCalledWith('/api/notes?page=1&limit=50')
  })

  it('loads older pages and rejects malformed pagination before fetching', async () => {
    const apiFetch = vi.fn(async () => jsonResponse({ notes: [] }))
    const deps = dependencies({ apiFetch })
    await handleWorkspaceMessage({ type: 'GET_NOTES_WORKSPACE', page: 3 }, {}, deps as any)
    expect(apiFetch).toHaveBeenCalledWith('/api/notes?page=3&limit=50')
    apiFetch.mockClear()
    for (const page of [0, -1, 1.5, '1&include_archived=true', 100001]) {
      const result = await handleWorkspaceMessage({ type: 'GET_NOTES_WORKSPACE', page }, {}, deps as any)
      expect(result.value.status).toBe(400)
    }
    expect(apiFetch).not.toHaveBeenCalled()
  })

  it('explains when production has not deployed the Notes API yet', async () => {
    const apiFetch = vi.fn(async () => new Response('<!doctype html><h1>Not Found</h1>', {
      status: 404,
      headers: { 'Content-Type': 'text/html' },
    }))

    const result = await handleWorkspaceMessage(
      { type: 'GET_NOTES_WORKSPACE' },
      {},
      dependencies({ apiFetch }) as any,
    )

    expect(result).toEqual({
      handled: true,
      value: {
        status: 404,
        data: {
          error: 'This ScholarCal deployment does not include the requested extension API yet. Deploy the latest server, then reload the extension.',
        },
      },
    })
  })

  it('creates a first-class note and refreshes the notes workspace', async () => {
    const apiFetch = vi.fn(async () => jsonResponse({ note: { id: 'note-2' } }, 201))
    const deps = dependencies({ apiFetch })
    const note = {
      title: 'Physics',
      content_json: { type: 'doc', content: [{ type: 'paragraph' }] },
      content_markdown: 'Physics notes',
    }

    const result = await handleWorkspaceMessage({ type: 'CREATE_NOTE', note }, {}, deps as any)

    expect(result).toEqual({
      handled: true,
      value: { status: 201, data: { note: { id: 'note-2' } } },
    })
    expect(apiFetch).toHaveBeenCalledWith('/api/notes', {
      method: 'POST',
      body: JSON.stringify(note),
    })
    expect(deps.broadcastMessage).toHaveBeenCalledWith({ type: 'WORKSPACE_UPDATED', area: 'notes' })
  })

  it('saves an opened note through the canonical versioned PATCH route', async () => {
    const apiFetch = vi.fn(async () => jsonResponse({ note: { id: 'note-2', version: 3 } }))
    const deps = dependencies({ apiFetch })
    const note = { expected_version: 2, title: 'Revised', content_json: { type: 'doc', content: [] } }
    const result = await handleWorkspaceMessage({ type: 'UPDATE_NOTE', noteId: 'note-2', note }, {}, deps as any)
    expect(result.value.status).toBe(200)
    expect(apiFetch).toHaveBeenCalledWith('/api/notes/note-2', { method: 'PATCH', body: JSON.stringify(note) })
    expect(deps.broadcastMessage).toHaveBeenCalledWith({ type: 'WORKSPACE_UPDATED', area: 'notes' })
  })

  it('creates extension events through the canonical pipeline with shared destination and participants', async () => {
    const apiFetch = vi.fn(async () => jsonResponse({ success: true }, 201))
    const deps = dependencies({ apiFetch })
    const result = await handleWorkspaceMessage({
      type: 'CREATE_WORKSPACE_EVENT', target: { kind: 'shared', calendarId: 'shared-1' },
      event: { title: 'Study group', start_time: '2026-09-23T14:00:00.000Z', end_time: '2026-09-23T15:00:00.000Z', attendees: ['friend@example.com'] },
    }, {}, deps as any)
    expect(result.value.status).toBe(201)
    expect(apiFetch).toHaveBeenCalledWith('/api/events', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(apiFetch.mock.calls[0][1].body)).toMatchObject({ shared_calendar_id: 'shared-1', attendees: ['friend@example.com'] })
  })

  it('keeps explicit note imports on the consent-gated import endpoint', async () => {
    const apiFetch = vi.fn(async () => jsonResponse({ note_id: 'note-3', deduplicated: false }, 201))
    const deps = dependencies({ apiFetch })
    const note = {
      title: 'Exported lecture',
      source: { provider: 'bettercampus' },
      notes_markdown: 'Pasted by the user',
      user_confirmed_import: true,
    }

    const result = await handleWorkspaceMessage({ type: 'IMPORT_NOTE', note }, {}, deps as any)

    expect(result).toEqual({
      handled: true,
      value: { status: 201, data: { note_id: 'note-3', deduplicated: false } },
    })
    expect(apiFetch).toHaveBeenCalledWith('/api/notes/import', {
      method: 'POST',
      body: JSON.stringify(note),
    })
    expect(deps.broadcastMessage).toHaveBeenCalledWith({ type: 'WORKSPACE_UPDATED', area: 'notes' })
  })

  it('opens the side panel for the sender tab and persists bounded context', async () => {
    const deps = dependencies()
    const result = await handleWorkspaceMessage(
      { type: 'OPEN_SIDE_PANEL', context: { assignmentTitle: 'Midterm review' } },
      { tab: { id: 42 } },
      deps as any,
    )

    expect(result).toEqual({ handled: true, value: { success: true } })
    expect((deps.chromeApi as any).sidePanel.open).toHaveBeenCalledWith({ tabId: 42 })
    expect((deps.chromeApi as any).storage.session.set).toHaveBeenCalledWith({
      scholarcal_sidepanel_context: { assignmentTitle: 'Midterm review' },
    })
    expect(deps.broadcastMessage).toHaveBeenCalledWith({
      type: 'SIDE_PANEL_CONTEXT_UPDATED',
      context: { assignmentTitle: 'Midterm review' },
    })
  })

  it('updates side-panel context without trying to open the panel again', async () => {
    const deps = dependencies()
    const context = {
      source: 'canvas_assignment',
      requestId: 'request-1',
      status: 'ready',
      proposalData: { stage: 'proposed' },
    }

    const result = await handleWorkspaceMessage(
      { type: 'UPDATE_SIDE_PANEL_CONTEXT', context },
      { tab: { id: 42 } },
      deps as any,
    )

    expect(result).toEqual({ handled: true, value: { success: true } })
    expect((deps.chromeApi as any).sidePanel.open).not.toHaveBeenCalled()
    expect((deps.chromeApi as any).storage.session.set).toHaveBeenCalledWith({
      scholarcal_sidepanel_context: context,
    })
    expect(deps.broadcastMessage).toHaveBeenCalledWith({
      type: 'SIDE_PANEL_CONTEXT_UPDATED',
      context,
    })
  })

  it('returns side-panel context once and clears it', async () => {
    const deps = dependencies()
    ;(deps.chromeApi as any).storage.session.get.mockResolvedValue({
      scholarcal_sidepanel_context: { source: 'canvas_calendar' },
    })

    const result = await handleWorkspaceMessage({ type: 'GET_SIDE_PANEL_CONTEXT' }, {}, deps as any)

    expect(result).toEqual({
      handled: true,
      value: { context: { source: 'canvas_calendar' } },
    })
    expect((deps.chromeApi as any).storage.session.remove).toHaveBeenCalledWith('scholarcal_sidepanel_context')
  })

  it('decodes base64 audio and uploads it as multipart FormData', async () => {
    const apiFetch = vi.fn(async (_path: string, _options?: any) => jsonResponse({ success: true }))
    const deps = dependencies({ apiFetch })
    const meetingId = '123e4567-e89b-42d3-a456-426614174000'

    const result = await handleWorkspaceMessage({
      type: 'UPLOAD_MEETING_AUDIO',
      meetingId,
      audioBase64: 'aGVsbG8=',
      mimeType: 'audio/webm',
      segmentIndex: 3,
      completed: true,
      startedAtMs: 1_000,
      endedAtMs: 2_000,
    }, {}, deps as any)

    expect(result).toEqual({ handled: true, value: { status: 200, data: { success: true } } })
    expect(apiFetch).toHaveBeenCalledOnce()
    const [path, options] = apiFetch.mock.calls[0]
    expect(path).toBe(`/api/meetings/${meetingId}/audio`)
    expect(options.body).toBeInstanceOf(FormData)
    expect(options.body.get('segment_index')).toBe('3')
    expect(options.body.get('completed')).toBe('true')
    expect((options.body.get('audio') as Blob).size).toBe(5)
  })

  it('round-trips base64 bytes and rejects malformed serialized audio', () => {
    const decoded = workspaceApiTestUtils.decodeAudioBase64('AAEC/f7/')
    expect([...new Uint8Array(decoded as ArrayBuffer)]).toEqual([0, 1, 2, 253, 254, 255])
    expect(workspaceApiTestUtils.decodeAudioBase64('not base64!')).toBeNull()
    expect(workspaceApiTestUtils.decodeAudioBase64('A')).toBeNull()
  })

  it('rejects invalid UUIDs, MIME types, and serialized audio before fetching', async () => {
    const apiFetch = vi.fn(async () => jsonResponse({}))
    const deps = dependencies({ apiFetch })
    const validId = '123e4567-e89b-42d3-a456-426614174000'

    for (const message of [
      { meetingId: 'not-a-uuid', audioBase64: 'aA==', mimeType: 'audio/webm', segmentIndex: 0 },
      { meetingId: validId, audioBase64: 'aA==', mimeType: 'text/html', segmentIndex: 0 },
      { meetingId: validId, audioBase64: 'not base64!', mimeType: 'audio/webm', segmentIndex: 0 },
    ]) {
      const result = await handleWorkspaceMessage({ type: 'UPLOAD_MEETING_AUDIO', ...message }, {}, deps as any)
      expect((result as any).value.status).toBe(400)
    }
    expect(apiFetch).not.toHaveBeenCalled()
  })

  it('stops an active recorder session when its lifecycle port disconnects', async () => {
    let connectListener: ((port: any) => void) | undefined
    let messageListener: ((message: any) => void) | undefined
    let disconnectListener: (() => void) | undefined
    const apiFetch = vi.fn(async () => jsonResponse({ success: true }))
    const chromeApi = {
      runtime: { onConnect: { addListener: vi.fn((listener) => { connectListener = listener }) } },
    }
    registerRecorderLifecycle(chromeApi as any, apiFetch)

    connectListener?.({
      name: 'scholarcal-recorder',
      onMessage: { addListener: (listener: (message: any) => void) => { messageListener = listener } },
      onDisconnect: { addListener: (listener: () => void) => { disconnectListener = listener } },
    })
    messageListener?.({ type: 'SESSION_STARTED', meetingId: '123e4567-e89b-42d3-a456-426614174000' })
    disconnectListener?.()
    await Promise.resolve()

    expect(apiFetch).toHaveBeenCalledWith(
      '/api/meetings/123e4567-e89b-42d3-a456-426614174000/stop',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"client_will_process":false'),
      }),
    )
  })

  it.each(['SESSION_STOPPED', 'SESSION_FINISHED'])('does not stop after a clean %s message', (terminalType) => {
    let connectListener: ((port: any) => void) | undefined
    let messageListener: ((message: any) => void) | undefined
    let disconnectListener: (() => void) | undefined
    const apiFetch = vi.fn()
    registerRecorderLifecycle({
      runtime: { onConnect: { addListener: (listener: (port: any) => void) => { connectListener = listener } } },
    } as any, apiFetch)
    connectListener?.({
      name: 'scholarcal-recorder',
      onMessage: { addListener: (listener: (message: any) => void) => { messageListener = listener } },
      onDisconnect: { addListener: (listener: () => void) => { disconnectListener = listener } },
    })
    messageListener?.({ type: 'SESSION_STARTED', meetingId: '123e4567-e89b-42d3-a456-426614174000' })
    messageListener?.({ type: terminalType })
    disconnectListener?.()
    expect(apiFetch).not.toHaveBeenCalled()
  })
})
