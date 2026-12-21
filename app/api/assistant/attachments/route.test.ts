import { beforeEach, describe, expect, it, vi } from 'vitest'

const authenticate = vi.hoisted(() => vi.fn())
const extract = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: authenticate }))
vi.mock('@/lib/assistant/attachmentExtraction', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/assistant/attachmentExtraction')>()),
  extractAssistantAttachmentContext: extract,
}))

import { POST } from './route'

function requestWith(file: File): Request {
  const form = new FormData()
  form.append('files', file)
  return new Request('https://scholarcal.com/api/assistant/attachments', { method: 'POST', body: form })
}

describe('POST /api/assistant/attachments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authenticate.mockResolvedValue({ user: { id: 'user-1' }, supabase: {} })
    extract.mockResolvedValue('Calculus exam: October 2 at 9am')
  })

  it('requires authentication', async () => {
    authenticate.mockResolvedValueOnce(null)
    const response = await POST(requestWith(new File(['pdf'], 'schedule.pdf', { type: 'application/pdf' })))
    expect(response.status).toBe(401)
    expect(extract).not.toHaveBeenCalled()
  })

  it('reads an attached PDF and returns bounded reference context', async () => {
    const response = await POST(requestWith(new File(['pdf'], 'schedule.pdf', { type: 'application/pdf' })))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.attachment_context).toContain('Calculus exam')
    expect(body.attachments).toEqual([
      expect.objectContaining({ filename: 'schedule.pdf', mime_type: 'application/pdf' }),
    ])
    expect(extract).toHaveBeenCalledWith([
      expect.objectContaining({ kind: 'pdf', filename: 'schedule.pdf', base64: expect.any(String) }),
    ])
  })

  it('rejects unsupported files before extraction', async () => {
    const response = await POST(requestWith(new File(['bad'], 'program.exe', { type: 'application/octet-stream' })))
    expect(response.status).toBe(415)
    expect(extract).not.toHaveBeenCalled()
  })
})
