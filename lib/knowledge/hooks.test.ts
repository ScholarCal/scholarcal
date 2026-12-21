import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAfter = vi.fn()
const mockDrainQueue = vi.fn()
const mockCreateEmbeddingProvider = vi.fn()
const mockCreateAdminClient = vi.fn()
const indexerDbs: unknown[] = []

vi.mock('next/server', () => ({ after: (task: () => unknown) => mockAfter(task) }))
vi.mock('./embeddings', () => ({ createEmbeddingProvider: () => mockCreateEmbeddingProvider() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mockCreateAdminClient() }))
vi.mock('./indexer', () => ({
  KnowledgeIndexer: class {
    constructor(db: unknown) {
      indexerDbs.push(db)
    }
    drainQueue(options: unknown) {
      return mockDrainQueue(options)
    }
  },
}))

import { refreshKnowledgeIndexInBackground } from './hooks'

const ADMIN_DB = { role: 'service_role' }

beforeEach(() => {
  vi.clearAllMocks()
  indexerDbs.length = 0
  mockDrainQueue.mockResolvedValue({ processed: 1 })
  mockCreateAdminClient.mockReturnValue(ADMIN_DB)
})

describe('refreshKnowledgeIndexInBackground (KNW-004)', () => {
  it('TC-KNW-HOOK-01: is a no-op without an embedding provider', () => {
    mockCreateEmbeddingProvider.mockReturnValue(null)
    refreshKnowledgeIndexInBackground({ userId: 'u1' })
    expect(mockAfter).not.toHaveBeenCalled()
    expect(mockDrainQueue).not.toHaveBeenCalled()
  })

  it('TC-KNW-HOOK-02: drains only the owner queue, after the response', async () => {
    mockCreateEmbeddingProvider.mockReturnValue({ model: 'm', embed: vi.fn() })
    refreshKnowledgeIndexInBackground({ userId: 'u1' })
    expect(mockDrainQueue).not.toHaveBeenCalled()
    expect(mockAfter).toHaveBeenCalledTimes(1)
    await mockAfter.mock.calls[0][0]()
    expect(mockDrainQueue).toHaveBeenCalledWith({ userId: 'u1', maxSources: 25 })
  })

  it('TC-KNW-HOOK-04: drains on the server-only admin client, never the request-scoped client', async () => {
    mockCreateEmbeddingProvider.mockReturnValue({ model: 'm', embed: vi.fn() })
    const requestDb = { role: 'authenticated' }
    refreshKnowledgeIndexInBackground({ db: requestDb, userId: 'u1' } as any)
    await mockAfter.mock.calls[0][0]()
    expect(mockCreateAdminClient).toHaveBeenCalledTimes(1)
    expect(indexerDbs).toEqual([ADMIN_DB])
    expect(mockDrainQueue).toHaveBeenCalledWith({ userId: 'u1', maxSources: 25 })
  })

  it('TC-KNW-HOOK-05: a missing service-role configuration is logged, not thrown', async () => {
    mockCreateEmbeddingProvider.mockReturnValue({ model: 'm', embed: vi.fn() })
    mockCreateAdminClient.mockImplementation(() => { throw new Error('Supabase service role is not configured') })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    refreshKnowledgeIndexInBackground({ userId: 'u1' })
    await expect(mockAfter.mock.calls[0][0]()).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    expect(mockDrainQueue).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('TC-KNW-HOOK-03: never throws — outside a request it runs detached and swallows failures', async () => {
    mockCreateEmbeddingProvider.mockReturnValue({ model: 'm', embed: vi.fn() })
    mockAfter.mockImplementation(() => { throw new Error('outside request scope') })
    mockDrainQueue.mockRejectedValue(new Error('db down'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(() => refreshKnowledgeIndexInBackground({ userId: 'u1' })).not.toThrow()
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    warn.mockRestore()
  })
})
