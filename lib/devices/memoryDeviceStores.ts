/** In-memory ports for DeviceRegistry tests (no Supabase). */
import { DeviceMessenger, type DeviceMessageRow } from './messages'
import type { DeviceJobNotifier } from './jobNotifications'
import { DeviceRegistry } from './registry'
import type { DeviceRecord } from './types'

export function memoryDeviceRegistry(options: { notifier?: DeviceJobNotifier } = {}) {
  const devices: DeviceRecord[] = []
  const codes: Array<{ userId: string; codeHash: string; expiresAt: string; consumedAt?: string }> = []
  const nonces = new Set<string>()
  const identities: Array<{ id: string; userId: string; did: string; publicKey: string; status: string }> = []
  const keys: Array<{ id: string; userId: string; key: string; label: string; revoked: boolean }> = []
  let n = 0
  const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
  const registry = new DeviceRegistry({
    devices: {
      async findById(id) { return devices.find((d) => d.id === id) ?? null },
      async findActiveByPublicKey(pk) { return devices.find((d) => d.public_key === pk && !d.revoked_at) ?? null },
      async listActive(userId) { return devices.filter((d) => d.user_id === userId && !d.revoked_at) },
      async insert(row) {
        const device = { ...row, id: uuid(), created_at: row.approved_at, revoked_at: null, mcp_api_key_id: null }
        devices.push(device)
        return device
      },
      async update(userId, id, patch) {
        const device = devices.find((d) => d.id === id && d.user_id === userId && !d.revoked_at)
        if (!device) return null
        Object.assign(device, patch)
        return device
      },
    },
    codes: {
      async create(input) { codes.push(input) },
      async consume(codeHash, now) {
        const code = codes.find((c) => c.codeHash === codeHash && !c.consumedAt && c.expiresAt > now)
        if (!code) return null
        code.consumedAt = now
        return { userId: code.userId }
      },
    },
    nonces: {
      async claim(did, nonce) {
        const key = `${did}|${nonce}`
        if (nonces.has(key)) return 'reused'
        nonces.add(key)
        return 'ok'
      },
    },
    identities: {
      async register({ userId, publicKey }) {
        const identity = { id: uuid(), userId, did: `did:cdi:scholarcal.com:${String(n).padStart(26, '0')}`, publicKey, status: 'active' }
        identities.push(identity)
        return { identityId: identity.id, did: identity.did }
      },
      async revoke(userId, identityId) {
        const identity = identities.find((i) => i.id === identityId && i.userId === userId)
        if (identity) identity.status = 'revoked'
      },
    },
    keys: {
      async issue({ userId, label }) {
        const key = { id: uuid(), userId, key: `sc-device-${n}`, label, revoked: false }
        keys.push(key)
        return { id: key.id, key: key.key }
      },
      async revoke(userId, keyId) {
        const key = keys.find((k) => k.id === keyId && k.userId === userId)
        if (key) key.revoked = true
      },
    },
  })
  const messages: DeviceMessageRow[] = []
  const messenger = new DeviceMessenger({
    notifier: options.notifier,
    devices: { async listActive(userId) { return devices.filter((d) => d.user_id === userId && !d.revoked_at) } },
    messages: {
      async findByMessageId(to, messageId) { return messages.find((m) => m.to_device_id === to && m.message_id === messageId) ?? null },
      async findById(userId, id) { return messages.find((m) => m.id === id && m.user_id === userId) ?? null },
      async countSince(userId, since) { return messages.filter((m) => m.user_id === userId && m.created_at >= since).length },
      async insert(row) {
        const message = { ...row, id: uuid(), reply: null, delivered_at: null, answered_at: null }
        messages.push(message)
        return message
      },
      async claimQueued(userId, to, now) {
        const hit = messages.filter((m) => m.user_id === userId && m.to_device_id === to && m.status === 'queued' && m.expires_at > now)
        for (const m of hit) Object.assign(m, { status: 'delivered', delivered_at: now })
        return hit.map((m) => ({ ...m }))
      },
      async listUnanswered(userId, to, now) {
        return messages.filter((m) => m.user_id === userId && m.to_device_id === to && m.status === 'delivered' && m.expires_at > now)
          .sort((a, b) => a.created_at.localeCompare(b.created_at)).map((m) => ({ ...m }))
      },
      async listForDevice(userId, deviceId, since, limit) {
        return messages.filter((m) => m.user_id === userId && (m.to_device_id === deviceId || m.from_device_id === deviceId) && m.created_at >= since)
          .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit).map((m) => ({ ...m }))
      },
      async settle(userId, id, to, patch) {
        const m = messages.find((x) => x.id === id && x.user_id === userId && x.to_device_id === to && ['queued', 'delivered'].includes(x.status))
        if (!m) return null
        Object.assign(m, patch)
        return { ...m }
      },
    },
  })
  return { registry, messenger, messages, devices, codes, identities, keys }
}
