/**
 * Verified machines (DEV-001, DEV-022..026, docs/spec/device-agents.md).
 *
 * A device is one of the owner's computers running the ScholarCal companion.
 * It has exactly one Ed25519 key, generated and kept on that machine; the
 * server only ever stores the public half. Every chat on the machine shares
 * the device's connection and is told apart by a conversation label, which
 * carries no authority.
 */

export const DEVICE_PLATFORMS = ['macos', 'windows', 'linux'] as const
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number]

/** A device that checked in within this window counts as online. */
export const DEVICE_PRESENCE_WINDOW_MS = 3 * 60_000
/** Single-use enrollment codes minted by the desktop app for its companion. */
export const ENROLLMENT_CODE_TTL_MS = 30 * 60_000
export const DEVICE_NAME_MAX = 40
export const MAX_DEVICES_PER_OWNER = 20

export type RuntimeModelReport = {
  runtime: string
  models: string[]
  default_model?: string
  default_available?: boolean
}

export type DeviceRecord = {
  id: string
  user_id: string
  identity_id: string
  did: string
  public_key: string
  name: string
  platform: DevicePlatform
  runtimes: string[]
  runtime_models: RuntimeModelReport[]
  mcp_api_key_id: string | null
  approved_at: string
  last_seen_at: string | null
  revoked_at: string | null
  created_at: string
}

/** The only shape an agent or the owner's UI sees: no keys, no identity ids. */
export type PublicDevice = {
  id: string
  name: string
  platform: DevicePlatform
  online: boolean
  last_seen_at: string | null
  runtimes: string[]
  runtime_models: RuntimeModelReport[]
  this_device: boolean
  added_at: string
}
