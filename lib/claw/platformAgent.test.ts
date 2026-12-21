import { describe, expect, it, vi } from 'vitest'
import { getOrProvisionPlatformAgent } from './platformAgent'
import { generateRegistryJwk } from './registryKeys'

const config = {
  jwk: generateRegistryJwk().jwk,
  kid: 'k1',
  issuer: 'https://scholarcal.com',
  host: 'scholarcal.com',
}

function sessionDb(opts: { existingPlatform?: any; ownerDid?: string; inserted?: any } = {}) {
  const inserts: any[] = []
  const from = (table: string) => {
    const builder: any = {
      _table: table,
      select: () => builder,
      eq: () => builder,
      limit: () =>
        Promise.resolve({
          data:
            builder._sel === 'platform'
              ? (opts.existingPlatform ? [opts.existingPlatform] : [])
              : (opts.ownerDid ? [{ owner_did: opts.ownerDid }] : []),
          error: null,
        }),
      insert: (payload: any) => {
        inserts.push({ table, payload })
        builder._sel = 'insert'
        return builder
      },
      single: () => Promise.resolve({ data: opts.inserted ?? null, error: null }),
    }
    // track which select we're in by inspecting eq('kind','platform') — simplify:
    builder.eq = (col: string, val: string) => {
      if (col === 'kind' && val === 'platform') builder._sel = 'platform'
      return builder
    }
    return builder
  }
  return { db: { from } as any, inserts }
}

describe('getOrProvisionPlatformAgent', () => {
  it('TC-PA-01: returns the existing platform agent without provisioning', async () => {
    const { db, inserts } = sessionDb({
      existingPlatform: { id: 'id1', did: 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYU5', owner_did: 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYU6', name: 'Kai' },
    })
    const serviceDb = { from: () => ({ insert: () => Promise.resolve({ error: null }) }) } as any

    const agent = await getOrProvisionPlatformAgent({ db, serviceDb, userId: 'u1', displayName: 'Kai', config })

    expect(agent).toMatchObject({ id: 'id1', name: 'Kai' })
    expect(inserts).toHaveLength(0)
  })

  it('TC-PA-02: provisions a new agent + custodies its key when none exists', async () => {
    const inserted = { id: 'new1', did: 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYU7', owner_did: 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYU8', name: 'My ScholarCal Agent' }
    const { db, inserts } = sessionDb({ inserted })
    const secretInserts: any[] = []
    const serviceDb = { from: () => ({ insert: (p: any) => { secretInserts.push(p); return Promise.resolve({ error: null }) } }) } as any

    const agent = await getOrProvisionPlatformAgent({ db, serviceDb, userId: 'u1', displayName: '', config })

    expect(agent.did).toMatch(/^did:cdi:scholarcal\.com:/)
    expect(inserts.some((i) => i.table === 'claw_agent_identities' && i.payload.kind === 'platform')).toBe(true)
    expect(secretInserts).toHaveLength(1)
    expect(typeof secretInserts[0].private_key).toBe('string')
  })
})
