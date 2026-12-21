import { describe, expect, it, vi } from 'vitest'
import {
  claimEventCommand,
  failEventCommand,
  findAnyCompletedEventCommand,
  findCompletedEventCommand,
} from './eventCommands'

describe('event command idempotency', () => {
  it('uses the service-role claim RPC for an application-authenticated API key', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ claimed: true, command_id: 'command-row', command_status: 'processing' }],
      error: null,
    })
    await expect(claimEventCommand({ rpc }, {
      idempotencyKey: 'request-key', operation: 'cancel', expectedVersion: 4,
      trustedUserId: 'user-1',
    })).resolves.toMatchObject({ state: 'claimed', commandId: 'command-row', compatibilityMode: false })
    expect(rpc).toHaveBeenCalledWith('claim_event_command_for_user', {
      p_user_id: 'user-1',
      p_idempotency_key: 'request-key',
      p_operation: 'cancel',
      p_expected_version: 4,
    })
  })

  it('claims a new command through the atomic RPC', async () => {
    const rpc = vi.fn(async () => ({ data: [{ claimed: true, command_id: 'command-row' }], error: null }))
    await expect(claimEventCommand({ rpc }, {
      idempotencyKey: 'request-key', operation: 'create', expectedVersion: null,
    })).resolves.toMatchObject({ state: 'claimed', compatibilityMode: false })
    expect(rpc).toHaveBeenCalledWith('claim_event_command', expect.objectContaining({ p_operation: 'create' }))
  })

  it('replays a completed receipt instead of allowing another write', async () => {
    const rpc = vi.fn(async () => ({ data: [{
      claimed: false, command_id: 'command-row', command_status: 'committed',
      user_event_id: 'event-row', receipt: { state: 'committed' },
    }], error: null }))
    await expect(claimEventCommand({ rpc }, {
      idempotencyKey: 'request-key', operation: 'create',
    })).resolves.toMatchObject({ state: 'replayed', eventId: 'event-row', receipt: { state: 'committed' } })
  })

  it('fails closed while the same command is already processing', async () => {
    const rpc = vi.fn(async () => ({ data: [{
      claimed: false, command_id: 'command-row', command_status: 'processing', receipt: {},
    }], error: null }))
    await expect(claimEventCommand({ rpc }, {
      idempotencyKey: 'request-key', operation: 'update',
    })).resolves.toMatchObject({ state: 'in_progress' })
  })

  it('marks a claimed command failed so the database can safely reclaim it', async () => {
    const eq = vi.fn(() => ({ eq }))
    const update = vi.fn(() => ({ eq }))
    const db = { from: vi.fn(() => ({ update })) }
    await failEventCommand(db, { idempotencyKey: 'request-key', error: 'provider failed' })
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', error: 'provider failed' }))
  })

  it('finds a completed receipt before performing unstable availability reads', async () => {
    const maybeSingle = vi.fn(async () => ({ data: {
      id: 'command-row', user_event_id: 'event-row', operation: 'create',
      status: 'committed', receipt: { state: 'committed' },
    }, error: null }))
    const chain: any = { select: vi.fn(() => chain), eq: vi.fn(() => chain), maybeSingle }
    const db = { from: vi.fn(() => chain) }
    await expect(findCompletedEventCommand(db, {
      idempotencyKey: 'request-key', operation: 'create',
    })).resolves.toMatchObject({ state: 'replayed', eventId: 'event-row' })
  })

  it('finds any completed operation before the model has extracted an intent', async () => {
    const maybeSingle = vi.fn(async () => ({ data: {
      id: 'command-row', user_event_id: 'event-row', operation: 'update',
      status: 'partially_synced', receipt: { state: 'partially_synced' },
    }, error: null }))
    const chain: any = { select: vi.fn(() => chain), eq: vi.fn(() => chain), maybeSingle }
    const db = { from: vi.fn(() => chain) }

    await expect(findAnyCompletedEventCommand(db, {
      idempotencyKey: 'request-key',
    })).resolves.toMatchObject({
      state: 'replayed',
      operation: 'update',
      status: 'partially_synced',
      eventId: 'event-row',
      receipt: { state: 'partially_synced' },
    })
  })

  it('does not replay an unfinished command at the request boundary', async () => {
    const maybeSingle = vi.fn(async () => ({ data: {
      id: 'command-row', user_event_id: 'event-row', operation: 'create',
      status: 'processing', receipt: {},
    }, error: null }))
    const chain: any = { select: vi.fn(() => chain), eq: vi.fn(() => chain), maybeSingle }

    await expect(findAnyCompletedEventCommand({ from: vi.fn(() => chain) }, {
      idempotencyKey: 'request-key',
    })).resolves.toBeNull()
  })
})

describe('failEventCommand owner scoping', () => {
  it('TC-EVCMD-FAIL-01: filters by user_id when given, so a service-role client cannot fail other users\' commands', async () => {
    const { failEventCommand } = await import('./eventCommands')
    const filters: Array<[string, unknown]> = []
    const builder: any = {
      update: () => builder,
      eq: (column: string, value: unknown) => { filters.push([column, value]); return builder },
      then: (resolve: any) => resolve({ error: null }),
    }
    await failEventCommand({ from: () => builder }, { idempotencyKey: 'k1', error: 'boom', userId: 'user-1' })
    expect(filters).toEqual(expect.arrayContaining([['idempotency_key', 'k1'], ['status', 'processing'], ['user_id', 'user-1']]))
  })
})
