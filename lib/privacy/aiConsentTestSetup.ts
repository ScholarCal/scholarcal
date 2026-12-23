import { vi } from 'vitest'

/**
 * Test accounts have never been asked about AI, which is what most accounts in
 * production look like. Tests of the choice itself mock or import the store.
 */
vi.mock('@/lib/privacy/aiConsentStore', () => ({ readAiDataConsent: vi.fn(async () => null) }))
