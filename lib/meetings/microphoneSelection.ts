/**
 * Choosing which microphone a meeting records from.
 *
 * ScholarCal never made this choice and never offered it. `getUserMedia` was
 * called with no `deviceId` constraint, nothing ever called `enumerateDevices`,
 * and there was no picker in the UI. The `mic_device_id` column exists on
 * `meeting_sessions` and `meetingCaptureSchema` accepts it — it was simply never
 * sent by anything and never read back.
 *
 * Leaving the choice implicit is not the same as getting the system default.
 * Chrome keeps its own per-origin microphone preference, so once a Bluetooth
 * headset, a Continuity mic, or a virtual device (Loopback, BlackHole, Krisp, a
 * conferencing app's driver) has been used on a site it keeps being used —
 * including after the macOS default is changed in System Settings. A virtual
 * device with nothing routed into it produces a valid, permanently silent
 * stream, which is indistinguishable from a quiet room until the transcript
 * comes back empty.
 *
 * So the device is now chosen explicitly, remembered, and shown.
 */

export type AudioInputDevice = {
  deviceId: string
  label: string
  groupId?: string
}

/**
 * The id that means "whatever the OS default is, including after it changes".
 *
 * Distinct from passing no constraint at all, which lets the browser apply its
 * own remembered preference instead.
 */
export const SYSTEM_DEFAULT_DEVICE_ID = 'default'

/** Devices the browser reports but that cannot be selected as an input. */
function isSelectable(device: AudioInputDevice): boolean {
  return Boolean(device.deviceId) && device.deviceId !== 'communications'
}

/**
 * The microphones worth offering.
 *
 * `communications` is a Windows alias for the default comms device and shows up
 * as a duplicate of an entry already in the list. Entries sharing a `groupId`
 * are the same physical device surfaced twice; the first wins.
 */
export function listSelectableMicrophones(devices: readonly AudioInputDevice[]): AudioInputDevice[] {
  const seenGroups = new Set<string>()
  const selectable: AudioInputDevice[] = []

  for (const device of devices) {
    if (!isSelectable(device)) continue
    // The default entry is kept even when it duplicates a group: it is the only
    // one that follows the OS.
    if (device.deviceId !== SYSTEM_DEFAULT_DEVICE_ID && device.groupId) {
      if (seenGroups.has(device.groupId)) continue
      seenGroups.add(device.groupId)
    }
    selectable.push(device)
  }

  return selectable
}

export type MicrophoneAvailability =
  /** Devices are enumerable and selectable. */
  | 'ready'
  /** Microphones exist, but the browser will not name them until access is granted. */
  | 'permission_required'
  /** No audio input hardware at all. */
  | 'none'

/**
 * Why the picker is empty, which is not always "there is no microphone".
 *
 * Until a page has been granted microphone access, browsers withhold device
 * identity to prevent fingerprinting: `enumerateDevices` still reports that an
 * `audioinput` exists, but with an empty `deviceId`, `label`, and `groupId`.
 * Those entries are correctly unselectable — an empty id cannot be passed as a
 * constraint — so the list comes back empty and the UI used to announce "No
 * microphone detected" to someone sitting in front of a working microphone.
 *
 * The consequence is worse than the wording. With nothing selectable,
 * `resolvePreferredMicrophone` returns null, `microphoneConstraint` omits
 * `deviceId` altogether, and the browser silently applies its own remembered
 * per-origin preference — the exact failure this module was written to end.
 *
 * Permission is per-origin, so this is the normal state on a dev server even
 * when production has been granted access for months.
 */
export function describeMicrophoneAvailability(
  devices: readonly AudioInputDevice[],
): MicrophoneAvailability {
  if (listSelectableMicrophones(devices).length > 0) return 'ready'
  return devices.length > 0 ? 'permission_required' : 'none'
}

/**
 * Which microphone to use, given what is plugged in and what was chosen before.
 *
 * Falls through: the remembered choice while it is still present, then the OS
 * default, then whatever exists. Returns null when there is no microphone at
 * all, which the caller reports rather than guessing around.
 */
export function resolvePreferredMicrophone(
  devices: readonly AudioInputDevice[],
  savedDeviceId?: string | null,
): string | null {
  const selectable = listSelectableMicrophones(devices)
  if (selectable.length === 0) return null

  if (savedDeviceId && selectable.some((device) => device.deviceId === savedDeviceId)) {
    return savedDeviceId
  }

  // Prefer the OS default over the first entry so that unplugging the remembered
  // device lands on what the machine is actually set to.
  if (selectable.some((device) => device.deviceId === SYSTEM_DEFAULT_DEVICE_ID)) {
    return SYSTEM_DEFAULT_DEVICE_ID
  }

  return selectable[0].deviceId
}

/**
 * What to show in the picker.
 *
 * Labels are empty until microphone permission has been granted — the browser
 * withholds them to avoid fingerprinting — so an unlabeled device still needs
 * something a person can tell apart.
 */
export function describeMicrophone(device: AudioInputDevice, index: number): string {
  const label = device.label.trim()
  if (label) {
    return device.deviceId === SYSTEM_DEFAULT_DEVICE_ID && !/^default/i.test(label)
      ? `System default — ${label}`
      : label
  }
  if (device.deviceId === SYSTEM_DEFAULT_DEVICE_ID) return 'System default microphone'
  return `Microphone ${index + 1}`
}

/**
 * Devices that commonly carry no voice.
 *
 * Aggregate and loopback drivers exist to route application audio, and one with
 * nothing routed into it records silence indefinitely. Selecting one is legal
 * and occasionally deliberate, so this warns rather than blocks.
 */
const VIRTUAL_DEVICE_PATTERNS = [
  /blackhole/i,
  /loopback/i,
  /soundflower/i,
  /aggregate device/i,
  /multi-output/i,
  /virtual/i,
  /vb-audio|vb-cable/i,
]

export function isLikelyVirtualDevice(device: AudioInputDevice): boolean {
  return VIRTUAL_DEVICE_PATTERNS.some((pattern) => pattern.test(device.label))
}

/** A warning to show under the picker, or null when the choice looks fine. */
export function describeMicrophoneRisk(device: AudioInputDevice | undefined): string | null {
  if (!device) return null
  if (!isLikelyVirtualDevice(device)) return null
  return `“${device.label}” is a virtual audio device. If nothing is routed into it, the recording will be silent.`
}

/**
 * The `audio` constraint for getUserMedia.
 *
 * `exact` on purpose. With `ideal`, a device that has been unplugged silently
 * falls back to another one and the recording captures the wrong microphone —
 * which is the failure this module exists to end. `exact` raises
 * `OverconstrainedError` instead, and the caller retries on the default and says
 * what happened.
 */
export function microphoneConstraint(input: {
  deviceId?: string | null
  /** Off when system audio is also being captured, or it filters the room out. */
  echoCancellation: boolean
}): MediaTrackConstraints {
  return {
    ...(input.deviceId ? { deviceId: { exact: input.deviceId } } : {}),
    echoCancellation: input.echoCancellation,
    noiseSuppression: true,
    autoGainControl: true,
  }
}

/**
 * A microphone failure, said in terms of what the user can do about it.
 *
 * Kept beside the selection logic because the two are read together: `exact`
 * makes a missing device fail loudly, and this is what that failure says.
 */
export function describeMicrophoneError(error: unknown): string {
  if (!(error instanceof DOMException)) {
    return error instanceof Error ? error.message : 'Could not start the microphone.'
  }
  switch (error.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone permission denied. Allow mic access in your browser settings and try again.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No microphone found. Connect an audio input device and try again.'
    case 'NotReadableError':
    case 'AbortError':
      return 'The microphone is in use by another application. Close anything else using it and try again.'
    default:
      return `Could not start the microphone: ${error.message}`
  }
}

/** True when the failure is worth retrying on the system default. */
export function isMissingDeviceError(error: unknown): boolean {
  return error instanceof DOMException
    && (error.name === 'OverconstrainedError' || error.name === 'NotFoundError')
}
