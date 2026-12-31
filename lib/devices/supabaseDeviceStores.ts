import {enabled} from '../mcpOAuth/config'
import {creditsLive} from '../credits/live'
/**
 * Supabase adapters for the device registry ports. Every query runs on the
 * service-role client (device requests carry no Supabase session), so each
 * one filters by the owner or device resolved by DeviceRegistry.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { withThreadNotes } from './threadNotes'
import { QueueDeviceJobNotifier } from './jobNotifications'
import { generateApiKey } from '@/lib/auth/apiKey'
import { mintDid } from '@/lib/claw/ait'
import { DeviceRegistry, type DeviceIdentityRegistrar, type DeviceKeyIssuer, type DeviceRepository, type EnrollmentCodeStore, type NonceLedger } from './registry'
import { DeviceMessenger, type DeviceMessageRepository, type DeviceMessageRow } from './messages'
import type { DeviceRecord } from './types'

const COLUMNS = 'id,user_id,identity_id,did,public_key,name,platform,runtimes,runtime_models,mcp_api_key_id,approved_at,last_seen_at,revoked_at,created_at'

function row(value: any): DeviceRecord {
  return { ...value, runtimes: Array.isArray(value?.runtimes) ? value.runtimes.filter((r: unknown) => typeof r === 'string') : [] }
}

function must(result: { data: any; error: any }, what: string): any {
  if (result.error) throw new Error(`${what}: ${result.error.message ?? 'database error'}`)
  return result.data
}

export class SupabaseDeviceRepository implements DeviceRepository {
  constructor(private readonly db: SupabaseClient) {}
  private get t() { return (this.db as any).from('agent_devices') }

  async findById(id: string) {
    const data = must(await this.t.select(COLUMNS).eq('id', id).maybeSingle(), 'device lookup')
    return data ? row(data) : null
  }
  async findActiveByPublicKey(publicKey: string) {
    const data = must(await this.t.select(COLUMNS).eq('public_key', publicKey).is('revoked_at', null).maybeSingle(), 'device lookup')
    return data ? row(data) : null
  }
  async listActive(userId: string) {
    const data = must(await this.t.select(COLUMNS).eq('user_id', userId).is('revoked_at', null).order('approved_at', { ascending: true }).limit(100), 'device list')
    return (data ?? []).map(row)
  }
  async insert(value: Parameters<DeviceRepository['insert']>[0]) {
    return row(must(await this.t.insert(value).select(COLUMNS).single(), 'device insert'))
  }
  async update(userId: string, id: string, patch: Parameters<DeviceRepository['update']>[2]) {
    const data = must(await this.t.update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id).eq('user_id', userId).is('revoked_at', null).select(COLUMNS).maybeSingle(), 'device update')
    return data ? row(data) : null
  }
}

export class SupabaseEnrollmentCodeStore implements EnrollmentCodeStore {
  constructor(private readonly db: SupabaseClient) {}
  async create(input: { userId: string; codeHash: string; expiresAt: string; createdAt: string }) {
    const t = (this.db as any).from('device_enrollment_codes')
    // Expired codes are never redeemable; prune them opportunistically.
    await t.delete().lt('expires_at', new Date(Date.parse(input.createdAt) - 24 * 3600_000).toISOString())
    must(await (this.db as any).from('device_enrollment_codes').insert({
      user_id: input.userId, code_hash: input.codeHash, expires_at: input.expiresAt, created_at: input.createdAt,
    }), 'enrollment code insert')
  }
  async consume(codeHash: string, now: string) {
    const data = must(await (this.db as any).from('device_enrollment_codes')
      .update({ consumed_at: now })
      .eq('code_hash', codeHash).is('consumed_at', null).gt('expires_at', now)
      .select('user_id').maybeSingle(), 'enrollment code claim')
    return data ? { userId: data.user_id as string } : null
  }
}

export class SupabaseNonceLedger implements NonceLedger {
  constructor(private readonly db: SupabaseClient) {}
  async claim(did: string, nonce: string) {
    const { error } = await (this.db as any).from('claw_request_nonces').insert({ agent_did: did, nonce })
    // Companions check in every few seconds; nonces older than the signature
    // window can never be replayed, so this identity's old ones are dropped.
    if (!error && Math.random() < 0.05) {
      await (this.db as any).from('claw_request_nonces').delete().eq('agent_did', did).lt('seen_at', new Date(Date.now() - 20 * 60_000).toISOString())
    }
    if (!error) return 'ok' as const
    return String(error.code) === '23505' || /duplicate key/i.test(String(error.message ?? '')) ? 'reused' as const : 'unavailable' as const
  }
}

export class SupabaseDeviceIdentityRegistrar implements DeviceIdentityRegistrar {
  constructor(private readonly db: SupabaseClient, private readonly host = process.env.CLAW_REGISTRY_HOST ?? 'scholarcal.com') {}
  async register(input: { userId: string; publicKey: string; name: string }) {
    const t = () => (this.db as any).from('claw_agent_identities')
    // One owner DID per user, shared with their other agents (lib/claw).
    const existing = must(await t().select('owner_did').eq('user_id', input.userId).limit(1), 'owner lookup')
    const ownerDid = existing?.[0]?.owner_did ?? mintDid(this.host)
    const did = mintDid(this.host)
    const name = input.name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'device'
    const data = must(await t().insert({
      user_id: input.userId, did, owner_did: ownerDid, name, framework: 'scholarcal-companion',
      public_key: input.publicKey, kind: 'device',
    }).select('id,did').single(), 'device identity insert')
    return { identityId: data.id as string, did: data.did as string }
  }
  async revoke(userId: string, identityId: string) {
    must(await (this.db as any).from('claw_agent_identities').update({ status: 'revoked' }).eq('id', identityId).eq('user_id', userId), 'device identity revoke')
  }
}

export class SupabaseDeviceKeyIssuer implements DeviceKeyIssuer {
  constructor(private readonly db: SupabaseClient) {}
  async issue(input: { userId: string; label: string }) {
    const { key, keyHash, keyPrefix } = generateApiKey()
    const payload = {
      user_id: input.userId, key_hash: keyHash, key_prefix: keyPrefix, label: input.label,
      scopes: ['agent:read', 'agent:write'],
    }
    const data=must(enabled() && creditsLive(input.userId)
      ? await (this.db as any).rpc('mcp_key',{payload,live:true})
      : await (this.db as any).from('api_keys').insert(payload).select('id').single(), 'device key insert')
    return { id: data.id as string, key }
  }
  async revoke(userId: string, keyId: string) {
    must(await (this.db as any).from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('id', keyId).eq('user_id', userId).is('revoked_at', null), 'device key revoke')
  }
}

/** Factory: the registry wired to Supabase (dependency inversion for routes). */
export function createDeviceRegistry(db: SupabaseClient): DeviceRegistry {
  return new DeviceRegistry({
    devices: new SupabaseDeviceRepository(db),
    codes: new SupabaseEnrollmentCodeStore(db),
    nonces: new SupabaseNonceLedger(db),
    identities: new SupabaseDeviceIdentityRegistrar(db),
    keys: new SupabaseDeviceKeyIssuer(db),
  })
}

const MESSAGE_COLUMNS = 'id,user_id,to_device_id,from_device_id,from_label,message_id,thread_id,body,runtime,model,status,reply,created_at,expires_at,delivered_at,answered_at'

export class SupabaseDeviceMessageRepository implements DeviceMessageRepository {
  constructor(private readonly db: SupabaseClient) {}
  private get t() { return (this.db as any).from('device_messages') }

  async findByMessageId(toDeviceId: string, messageId: string) {
    return (must(await this.t.select(MESSAGE_COLUMNS).eq('to_device_id', toDeviceId).eq('message_id', messageId).maybeSingle(), 'message lookup') ?? null) as DeviceMessageRow | null
  }
  async findById(userId: string, id: string) {
    return (must(await this.t.select(MESSAGE_COLUMNS).eq('id', id).eq('user_id', userId).maybeSingle(), 'message lookup') ?? null) as DeviceMessageRow | null
  }
  async countSince(userId: string, since: string) {
    const { count, error } = await this.t.select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since)
    if (error) throw new Error(`message count: ${error.message}`)
    return count ?? 0
  }
  async insert(value: Parameters<DeviceMessageRepository['insert']>[0]) {
    return must(await this.t.insert(value).select(MESSAGE_COLUMNS).single(), 'message insert') as DeviceMessageRow
  }
  async claimQueued(userId: string, toDeviceId: string, now: string) {
    return (must(await this.t.update({ status: 'delivered', delivered_at: now })
      .eq('user_id', userId).eq('to_device_id', toDeviceId).eq('status', 'queued').gt('expires_at', now)
      .select(MESSAGE_COLUMNS), 'message claim') ?? []) as DeviceMessageRow[]
  }
  async listUnanswered(userId: string, toDeviceId: string, now: string) {
    const rows = (must(await this.t.select(MESSAGE_COLUMNS).eq('user_id', userId).eq('to_device_id', toDeviceId)
      .eq('status', 'delivered').gt('expires_at', now).order('created_at', { ascending: true }).limit(500), 'message inbox') ?? []) as DeviceMessageRow[]
    // A first message defaults to its own thread ID. Limit concurrent lookups
    // when a companion reconnects with a backlog of follow-ups.
    const inbox: DeviceMessageRow[] = []
    for (let i = 0; i < rows.length; i += 8) {
      inbox.push(...await Promise.all(rows.slice(i, i + 8).map(row =>
        row.thread_id === row.message_id ? row : withThreadNotes(this.db, row))))
    }
    return inbox
  }
  async listForDevice(userId: string, deviceId: string, since: string, limit: number) {
    return (must(await this.t.select(MESSAGE_COLUMNS).eq('user_id', userId)
      .or(`to_device_id.eq.${deviceId},from_device_id.eq.${deviceId}`)
      .gte('created_at', since).order('created_at', { ascending: false }).limit(limit), 'message list') ?? []) as DeviceMessageRow[]
  }
  async settle(userId: string, id: string, toDeviceId: string, patch: Parameters<DeviceMessageRepository['settle']>[3]) {
    return (must(await this.t.update(patch).eq('id', id).eq('user_id', userId).eq('to_device_id', toDeviceId)
      .in('status', ['queued', 'delivered']).select(MESSAGE_COLUMNS).maybeSingle(), 'message settle') ?? null) as DeviceMessageRow | null
  }
}

export function createDeviceMessenger(db: SupabaseClient): DeviceMessenger {
  return new DeviceMessenger({ messages: new SupabaseDeviceMessageRepository(db), devices: new SupabaseDeviceRepository(db), notifier: new QueueDeviceJobNotifier(db as any) })
}
