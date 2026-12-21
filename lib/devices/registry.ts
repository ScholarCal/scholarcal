import { createHash, randomBytes } from 'node:crypto'
import { verifyPop } from '@/lib/claw/pop'
import { cleanDeviceName, cleanRuntimeModels, cleanRuntimes, isDevicePlatform, publicDevice } from './presence'
import { ENROLLMENT_CODE_TTL_MS, MAX_DEVICES_PER_OWNER, type DevicePlatform, type DeviceRecord, type PublicDevice } from './types'

/* ------------------------------------------------------------------ ports */
// Narrow interfaces (CLAUDE.md, interface segregation): each route depends
// only on what it calls; Supabase adapters live in supabaseDeviceStores.ts.

export interface DeviceRepository {
  findById(id: string): Promise<DeviceRecord | null>
  findActiveByPublicKey(publicKey: string): Promise<DeviceRecord | null>
  listActive(userId: string): Promise<DeviceRecord[]>
  insert(row: Omit<DeviceRecord, 'id' | 'created_at' | 'revoked_at' | 'mcp_api_key_id'>): Promise<DeviceRecord>
  /** Applies the patch only to an active device of this owner. */
  update(userId: string, id: string, patch: Partial<Pick<DeviceRecord, 'name' | 'runtimes' | 'runtime_models' | 'last_seen_at' | 'mcp_api_key_id' | 'revoked_at'>>): Promise<DeviceRecord | null>
}

export interface EnrollmentCodeStore {
  create(input: { userId: string; codeHash: string; expiresAt: string; createdAt: string }): Promise<void>
  /** Marks an unexpired, unused code consumed; returns its owner, or null. */
  consume(codeHash: string, now: string): Promise<{ userId: string } | null>
}

export interface NonceLedger {
  claim(did: string, nonce: string): Promise<'ok' | 'reused' | 'unavailable'>
}

/** DEV-001: a device is a Clawdentity agent identity (bring-your-own key path). */
export interface DeviceIdentityRegistrar {
  register(input: { userId: string; publicKey: string; name: string }): Promise<{ identityId: string; did: string }>
  revoke(userId: string, identityId: string): Promise<void>
}

/** DEV-025: the scoped ScholarCal key the companion's local MCP bridge uses. */
export interface DeviceKeyIssuer {
  issue(input: { userId: string; label: string }): Promise<{ id: string; key: string }>
  revoke(userId: string, keyId: string): Promise<void>
}

/* ---------------------------------------------------------------- results */

export type DeviceError = { ok: false; status: number; error: string; message: string }
export type DeviceResult<T> = { ok: true; value: T } | DeviceError

const fail = (status: number, error: string, message: string): DeviceError => ({ ok: false, status, error, message })

export type SignedRequest = {
  method: string
  pathWithQuery: string
  rawBody: string
  headers: { authorization: string | null; timestamp: string | null; nonce: string | null; bodySha256: string | null; proof: string | null }
}

export function signedRequestParts(request: Request, rawBody: string): SignedRequest {
  const url = new URL(request.url)
  const h = request.headers
  return {
    method: request.method,
    pathWithQuery: url.pathname + url.search,
    rawBody,
    headers: {
      authorization: h.get('authorization'),
      timestamp: h.get('x-claw-timestamp'),
      nonce: h.get('x-claw-nonce'),
      bodySha256: h.get('x-claw-body-sha256'),
      proof: h.get('x-claw-proof'),
    },
  }
}

/** Header scheme for requests signed by an enrolled device key. */
export const DEVICE_AUTH_SCHEME = 'ScholarCal-Device'

export function hashEnrollmentCode(code: string): string {
  return createHash('sha256').update(code).digest('hex')
}

const ENROLLMENT_CODE = /^[A-Za-z0-9_-]{43}$/
const PUBLIC_KEY = /^[A-Za-z0-9_-]{43}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type EnrollInput = {
  code: unknown
  publicKey: unknown
  name: unknown
  platform: unknown
  runtimes: unknown
}

/**
 * The owner's registry of verified machines. Pure policy over injected ports;
 * every lookup is scoped by the owner resolved from a session, an enrollment
 * code or the device's own signature, never from request text.
 */
export class DeviceRegistry {
  constructor(private readonly deps: {
    devices: DeviceRepository
    codes: EnrollmentCodeStore
    nonces: NonceLedger
    identities: DeviceIdentityRegistrar
    keys: DeviceKeyIssuer
    randomCode?: () => string
  }) {}

  /** Minted by the desktop app (signed-in owner) and handed to its companion over a private pipe. */
  async mintEnrollmentCode(userId: string, now: Date): Promise<{ code: string; expires_at: string }> {
    const code = this.deps.randomCode?.() ?? randomBytes(32).toString('base64url')
    const expires_at = new Date(now.getTime() + ENROLLMENT_CODE_TTL_MS).toISOString()
    await this.deps.codes.create({ userId, codeHash: hashEnrollmentCode(code), expiresAt: expires_at, createdAt: now.toISOString() })
    return { code, expires_at }
  }

  /**
   * DEV-001/023: the companion adds its machine once the owner tapped "Add".
   * The request is signed by the new device key itself (proof of possession),
   * so a stolen code alone cannot register someone else's key.
   */
  async enroll(input: EnrollInput, request: SignedRequest, now: Date): Promise<DeviceResult<{ device: DeviceRecord; created: boolean }>> {
    if (typeof input.code !== 'string' || !ENROLLMENT_CODE.test(input.code)) return fail(400, 'INVALID_CODE', 'The sign-in code from the ScholarCal app is missing or malformed.')
    if (typeof input.publicKey !== 'string' || !PUBLIC_KEY.test(input.publicKey) || Buffer.from(input.publicKey, 'base64url').length !== 32) {
      return fail(400, 'INVALID_PUBLIC_KEY', 'public_key must be a base64url 32-byte Ed25519 key.')
    }
    if (!isDevicePlatform(input.platform)) return fail(400, 'INVALID_PLATFORM', 'platform must be macos, windows or linux.')
    const name = cleanDeviceName(input.name) ?? 'My computer'
    if ((request.headers.authorization ?? '').trim() !== `${DEVICE_AUTH_SCHEME} enroll`) return fail(401, 'MISSING_DEVICE_SIGNATURE', 'Sign the request with the new device key.')
    const pop = verifySigned(request, input.publicKey, now)
    if (!pop.ok) return fail(401, pop.error, 'The device signature did not verify.')

    const nonce = await this.deps.nonces.claim(`enroll:${input.publicKey}`, request.headers.nonce!)
    if (nonce !== 'ok') return fail(nonce === 'reused' ? 401 : 503, nonce === 'reused' ? 'NONCE_REUSED' : 'NONCE_STORE_UNAVAILABLE', 'Try again.')
    const claim = await this.deps.codes.consume(hashEnrollmentCode(input.code), now.toISOString())
    if (!claim) return fail(401, 'CODE_EXPIRED', 'This sign-in code was already used or has expired. Open ScholarCal on this computer to get a new one.')

    const existing = await this.deps.devices.findActiveByPublicKey(input.publicKey)
    if (existing) {
      if (existing.user_id !== claim.userId) return fail(409, 'KEY_IN_USE', 'This device key belongs to another account. Reset the companion on this computer.')
      return { ok: true, value: { device: existing, created: false } }
    }
    const owned = await this.deps.devices.listActive(claim.userId)
    if (owned.length >= MAX_DEVICES_PER_OWNER) return fail(409, 'TOO_MANY_DEVICES', `You already have ${MAX_DEVICES_PER_OWNER} machines. Remove one in Settings, Your machines.`)

    const identity = await this.deps.identities.register({ userId: claim.userId, publicKey: input.publicKey, name })
    const at = now.toISOString()
    const device = await this.deps.devices.insert({
      user_id: claim.userId,
      identity_id: identity.identityId,
      did: identity.did,
      public_key: input.publicKey,
      name,
      platform: input.platform as DevicePlatform,
      runtimes: cleanRuntimes(input.runtimes),
      runtime_models: [],
      approved_at: at,
      last_seen_at: at,
    })
    return { ok: true, value: { device, created: true } }
  }

  /** Verifies a request signed by an enrolled, unrevoked device key (DEV-001). */
  async authenticate(request: SignedRequest, now: Date): Promise<DeviceResult<DeviceRecord>> {
    const auth = (request.headers.authorization ?? '').trim()
    if (!auth.startsWith(`${DEVICE_AUTH_SCHEME} `)) return fail(401, 'MISSING_DEVICE_SIGNATURE', 'Sign the request with this machine\'s device key.')
    const deviceId = auth.slice(DEVICE_AUTH_SCHEME.length + 1).trim()
    if (!UUID.test(deviceId)) return fail(401, 'UNKNOWN_DEVICE', 'This machine is not on your list.')
    const device = await this.deps.devices.findById(deviceId)
    if (!device) return fail(401, 'UNKNOWN_DEVICE', 'This machine is not on your list.')
    if (device.revoked_at) return fail(410, 'DEVICE_REMOVED', 'This machine was removed from your list. Add it again from the ScholarCal app on it.')
    const pop = verifySigned(request, device.public_key, now)
    if (!pop.ok) return fail(401, pop.error, 'The device signature did not verify.')
    const nonce = await this.deps.nonces.claim(device.did, request.headers.nonce!)
    if (nonce !== 'ok') return fail(nonce === 'reused' ? 401 : 503, nonce === 'reused' ? 'NONCE_REUSED' : 'NONCE_STORE_UNAVAILABLE', 'Try again.')
    return { ok: true, value: device }
  }

  /** DEV-023: presence is per device. */
  async heartbeat(device: DeviceRecord, runtimes: unknown, now: Date, runtimeModels?: unknown): Promise<DeviceRecord> {
    const patch: Parameters<DeviceRepository['update']>[2] = { last_seen_at: now.toISOString() }
    if (runtimes !== undefined) {
      patch.runtimes = cleanRuntimes(runtimes)
      patch.runtime_models = cleanRuntimeModels(runtimeModels, patch.runtimes)
    }
    return (await this.deps.devices.update(device.user_id, device.id, patch)) ?? device
  }

  /**
   * DEV-025: one ScholarCal key per machine for every chat on it. Issuing a
   * new one revokes the old, so a machine never holds more than one.
   */
  async issueMcpKey(device: DeviceRecord): Promise<{ key: string }> {
    const previous = device.mcp_api_key_id
    const issued = await this.deps.keys.issue({ userId: device.user_id, label: `Agents on ${device.name}`.slice(0, 64) })
    await this.deps.devices.update(device.user_id, device.id, { mcp_api_key_id: issued.id })
    if (previous && previous !== issued.id) await this.deps.keys.revoke(device.user_id, previous)
    return { key: issued.key }
  }

  /** The machine whose one ScholarCal key made an agent call, if any. */
  async deviceForKey(userId: string, keyId: string | null | undefined): Promise<DeviceRecord | null> {
    if (!keyId) return null
    return (await this.deps.devices.listActive(userId)).find((row) => row.mcp_api_key_id === keyId) ?? null
  }

  async list(userId: string, now: Date, currentKeyId?: string | null): Promise<PublicDevice[]> {
    const rows = await this.deps.devices.listActive(userId)
    return rows
      .map((row) => publicDevice(row, now, currentKeyId))
      .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name))
  }

  async rename(userId: string, id: string, value: unknown, now: Date): Promise<DeviceResult<PublicDevice>> {
    const name = cleanDeviceName(value)
    if (!name) return fail(400, 'INVALID_NAME', 'Give the machine a name of 1 to 40 characters.')
    if (!UUID.test(id)) return fail(404, 'NOT_FOUND', 'That machine is not on your list.')
    const row = await this.deps.devices.update(userId, id, { name })
    return row ? { ok: true, value: publicDevice(row, now) } : fail(404, 'NOT_FOUND', 'That machine is not on your list.')
  }

  /** Removing a machine cuts off every chat on it at once (its one key goes). */
  async remove(userId: string, id: string, now: Date): Promise<DeviceResult<{ removed: true }>> {
    if (!UUID.test(id)) return fail(404, 'NOT_FOUND', 'That machine is not on your list.')
    const before = (await this.deps.devices.listActive(userId)).find((row) => row.id === id)
    if (!before) return fail(404, 'NOT_FOUND', 'That machine is not on your list.')
    await this.deps.devices.update(userId, id, { revoked_at: now.toISOString() })
    if (before.mcp_api_key_id) await this.deps.keys.revoke(userId, before.mcp_api_key_id)
    await this.deps.identities.revoke(userId, before.identity_id)
    return { ok: true, value: { removed: true } }
  }
}

function verifySigned(request: SignedRequest, publicKey: string, now: Date) {
  return verifyPop({
    method: request.method,
    pathWithQuery: request.pathWithQuery,
    timestamp: request.headers.timestamp,
    nonce: request.headers.nonce,
    bodySha256Header: request.headers.bodySha256,
    proof: request.headers.proof,
    rawBody: request.rawBody,
    agentPublicKey: publicKey,
    now,
  })
}
