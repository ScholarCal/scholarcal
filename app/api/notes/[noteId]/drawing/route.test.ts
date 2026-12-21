import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: (request: Request) => mockAuthenticateRequest(request),
}))

import { GET, PUT } from './route'

/**
 * A drawing is attached to a note, so every path through here has to prove the
 * note belongs to the caller before it reads or writes anything — RLS enforces
 * it too, but a policy violation surfacing as a 500 tells the client nothing.
 */

type TableHandlers = Record<string, unknown>

function supabaseWith(tables: TableHandlers) {
  return { from: vi.fn((table: string) => tables[table] ?? {}) }
}

/** `.select().eq().eq().is().maybeSingle()` — the note ownership probe. */
function noteLookup(result: unknown) {
  const maybeSingle = vi.fn(() => Promise.resolve({ data: result, error: null }))
  const is = vi.fn(() => ({ maybeSingle }))
  const eqUser = vi.fn(() => ({ is }))
  const eqId = vi.fn(() => ({ eq: eqUser }))
  return { select: vi.fn(() => ({ eq: eqId })) }
}

function request(body?: unknown) {
  return new Request('http://localhost/api/notes/n1/drawing', {
    method: body === undefined ? 'GET' : 'PUT',
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  })
}

const params = { params: Promise.resolve({ noteId: 'n1' }) }

beforeEach(() => {
  vi.clearAllMocks()
})

describe('GET /api/notes/[noteId]/drawing', () => {
  it('TC-DRWAPI-01: refuses an unauthenticated caller', async () => {
    mockAuthenticateRequest.mockResolvedValue(null)
    expect((await GET(request(), params)).status).toBe(401)
  })

  it("TC-DRWAPI-02: will not read a drawing on someone else's note", async () => {
    mockAuthenticateRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: supabaseWith({ notes: noteLookup(null) }),
    })
    const response = await GET(request(), params)
    expect(response.status).toBe(404)
  })

  it('TC-DRWAPI-03: an empty canvas is not an error', async () => {
    // Nothing is written until the user actually draws, so a note with no
    // drawing row is the normal case and must not read as a failure.
    const drawings = {
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })) })) })),
      })),
    }
    mockAuthenticateRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: supabaseWith({ notes: noteLookup({ id: 'n1' }), note_drawings: drawings }),
    })

    const response = await GET(request(), params)
    const json = await response.json()
    expect(response.status).toBe(200)
    expect(json.drawing.version).toBe(0)
    expect(json.drawing.scene.elements).toEqual([])
  })
})

describe('PUT /api/notes/[noteId]/drawing', () => {
  it('TC-DRWAPI-04: rejects a scene the editor would crash on', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: supabaseWith({ notes: noteLookup({ id: 'n1' }) }),
    })
    const response = await PUT(request({ scene: { appState: {} }, expected_version: 0 }), params)
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('DRAWING_INVALID')
  })

  it('TC-DRWAPI-05: validates before it checks ownership, and still refuses to write', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: supabaseWith({ notes: noteLookup(null) }),
    })
    const response = await PUT(request({ scene: { elements: [], appState: {} }, expected_version: 0 }), params)
    expect(response.status).toBe(404)
  })

  it('TC-DRWAPI-06: reports a conflict rather than overwriting another tab', async () => {
    // A drawing cannot be reconstructed from two partial versions, so a stale
    // save is refused and surfaced instead of merged.
    const drawings = {
      update: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              select: vi.fn(() => ({ maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })) })),
            })),
          })),
        })),
      })),
    }
    mockAuthenticateRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: supabaseWith({ notes: noteLookup({ id: 'n1' }), note_drawings: drawings }),
    })

    const response = await PUT(request({ scene: { elements: [], appState: {} }, expected_version: 3 }), params)
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('DRAWING_VERSION_CONFLICT')
  })

  it('TC-DRWAPI-07: stores a sanitized scene, not what the client sent', async () => {
    let inserted: Record<string, unknown> | null = null
    const drawings = {
      insert: vi.fn((row: Record<string, unknown>) => {
        inserted = row
        return {
          select: vi.fn(() => ({
            maybeSingle: vi.fn(() => Promise.resolve({ data: { ...row, version: 1 }, error: null })),
          })),
        }
      }),
    }
    mockAuthenticateRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: supabaseWith({ notes: noteLookup({ id: 'n1' }), note_drawings: drawings }),
    })

    const response = await PUT(request({
      scene: {
        elements: [{ type: 'rectangle' }],
        appState: { viewBackgroundColor: '#fff', selectedElementIds: { a: true } },
        files: { f1: { id: 'f1', dataURL: 'data:image/png;base64,AAAA' } },
      },
      expected_version: 0,
    }), params)

    expect(response.status).toBe(200)
    const scene = (inserted as unknown as { scene: Record<string, any> }).scene
    // Transient interaction state dropped, inlined image bytes stripped.
    expect(scene.appState).toEqual({ viewBackgroundColor: '#fff' })
    expect(scene.files.f1.dataURL).toBeUndefined()
    expect(scene.elements).toHaveLength(1)
  })

  it('TC-DRWAPI-08: acknowledges a save with its version instead of echoing the scene back', async () => {
    // PERF-010: the client only needs the new version. Echoing a multi-megabyte
    // scene doubled the transfer of every save.
    const select = vi.fn(() => ({
      maybeSingle: vi.fn(() => Promise.resolve({
        data: { version: 4, updated_at: '2026-11-18T00:00:00Z' },
        error: null,
      })),
    }))
    const drawings = {
      update: vi.fn(() => ({
        eq: vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(() => ({ select })) })) })),
      })),
    }
    mockAuthenticateRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: supabaseWith({ notes: noteLookup({ id: 'n1' }), note_drawings: drawings }),
    })

    const response = await PUT(request({ scene: { elements: [{ id: 'a' }], appState: {} }, expected_version: 3 }), params)
    const json = await response.json()
    expect(response.status).toBe(200)
    expect(select).toHaveBeenCalledWith('version,updated_at')
    expect(json).toEqual({ success: true, drawing: { version: 4, updated_at: '2026-11-18T00:00:00Z' } })
  })

  it('TC-DRWAPI-09: the first save is acknowledged the same way', async () => {
    const select = vi.fn(() => ({
      maybeSingle: vi.fn(() => Promise.resolve({ data: { version: 1, updated_at: 't' }, error: null })),
    }))
    const drawings = { insert: vi.fn(() => ({ select })) }
    mockAuthenticateRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: supabaseWith({ notes: noteLookup({ id: 'n1' }), note_drawings: drawings }),
    })

    const response = await PUT(request({ scene: { elements: [], appState: {} }, expected_version: 0 }), params)
    expect(select).toHaveBeenCalledWith('version,updated_at')
    expect(await response.json()).toEqual({ success: true, drawing: { version: 1, updated_at: 't' } })
  })
})
