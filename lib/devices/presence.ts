import { DEVICE_NAME_MAX, DEVICE_PLATFORMS, DEVICE_PRESENCE_WINDOW_MS, type DevicePlatform, type DeviceRecord, type PublicDevice, type RuntimeModelReport } from './types'

/** DEV-023: online means the device itself checked in recently, per device. */
export function isDeviceOnline(lastSeenAt: string | null, now: Date): boolean {
  if (!lastSeenAt) return false
  const seen = Date.parse(lastSeenAt)
  return Number.isFinite(seen) && now.getTime() - seen <= DEVICE_PRESENCE_WINDOW_MS && seen <= now.getTime() + 60_000
}

export function publicDevice(row: DeviceRecord, now: Date, currentKeyId?: string | null): PublicDevice {
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    online: isDeviceOnline(row.last_seen_at, now),
    last_seen_at: row.last_seen_at,
    runtimes: [...row.runtimes],
    runtime_models: cleanRuntimeModels(row.runtime_models, row.runtimes),
    this_device: Boolean(currentKeyId) && row.mcp_api_key_id === currentKeyId,
    added_at: row.approved_at,
  }
}

/** A name the owner picks ("Legion"); control characters and runs of spaces are dropped. */
export function cleanDeviceName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, DEVICE_NAME_MAX).trim()
  return name || null
}

export function isDevicePlatform(value: unknown): value is DevicePlatform {
  return typeof value === 'string' && (DEVICE_PLATFORMS as readonly string[]).includes(value)
}

/**
 * Runtimes a device reports it can run. Only known shapes are kept, so an
 * agent reading list_devices never sees free text written by a device.
 */
const RUNTIME = /^(claude-code|codex|openrouter|(?:ollama|local):[A-Za-z0-9][A-Za-z0-9._:/-]{0,127})$/
export function cleanRuntimes(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const runtime = item.trim()
    if (RUNTIME.test(runtime) && !out.includes(runtime)) out.push(runtime)
    if (out.length >= 24) break
  }
  return out
}

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/
const isModel = (value: unknown): value is string => typeof value === 'string' && MODEL_ID.test(value)

/** DEV-045: keep bounded identifier lists only, never labels or config text. */
export function cleanRuntimeModels(value: unknown, runtimes: string[]): RuntimeModelReport[] {
  if (!Array.isArray(value)) return []
  const reports = new Map<string, RuntimeModelReport>()
  for (const item of value) {
    if (!item || typeof item.runtime !== 'string' || !runtimes.includes(item.runtime)
        || reports.has(item.runtime) || !Array.isArray(item.models)) continue
    const models = new Set<string>()
    for (const model of item.models) {
      if (isModel(model)) models.add(model)
      if (models.size === 24) break
    }
    const report: RuntimeModelReport = { runtime: item.runtime, models: [...models] }
    if (isModel(item.default_model)) {
      report.default_model = item.default_model
      if (typeof item.default_available === 'boolean') report.default_available = item.default_available
    }
    reports.set(item.runtime, report)
    if (reports.size === 24 || reports.size === runtimes.length) break
  }
  return [...reports.values()]
}

/**
 * DEV-022: the automatic label that tells chats on one machine apart. It is a
 * routing hint only and never grants anything.
 */
const LABEL = /^[a-z0-9][a-z0-9._-]{0,63}$/i
export function cleanConversationLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const label = value.trim()
  return LABEL.test(label) ? label : null
}
