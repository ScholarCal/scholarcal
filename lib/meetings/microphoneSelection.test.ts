import { describe, expect, it } from 'vitest'

import {
  SYSTEM_DEFAULT_DEVICE_ID,
  describeMicrophone,
  describeMicrophoneRisk,
  isLikelyVirtualDevice,
  describeMicrophoneAvailability,
  listSelectableMicrophones,
  describeMicrophoneError,
  isMissingDeviceError,
  microphoneConstraint,
  resolvePreferredMicrophone,
  type AudioInputDevice,
} from './microphoneSelection'

const DEFAULT: AudioInputDevice = { deviceId: 'default', label: 'Default — MacBook Pro Microphone', groupId: 'g1' }
const BUILT_IN: AudioInputDevice = { deviceId: 'builtin', label: 'MacBook Pro Microphone', groupId: 'g1' }
const HEADSET: AudioInputDevice = { deviceId: 'airpods', label: 'AirPods Pro', groupId: 'g2' }
const LOOPBACK: AudioInputDevice = { deviceId: 'bh', label: 'BlackHole 2ch', groupId: 'g3' }

describe('what gets offered', () => {
  it('TC-MIC-01: keeps the OS default entry even though it duplicates a group', () => {
    // It is the only entry that follows System Settings when the default changes.
    const list = listSelectableMicrophones([DEFAULT, BUILT_IN, HEADSET])
    expect(list.map((d) => d.deviceId)).toEqual(['default', 'builtin', 'airpods'])
  })

  it('TC-MIC-02: collapses one physical device surfaced twice', () => {
    const twin = { ...BUILT_IN, deviceId: 'builtin-2' }
    expect(listSelectableMicrophones([BUILT_IN, twin]).map((d) => d.deviceId)).toEqual(['builtin'])
  })

  it('TC-MIC-03: drops the Windows communications alias and empty ids', () => {
    const comms = { deviceId: 'communications', label: 'Communications', groupId: 'g1' }
    expect(listSelectableMicrophones([comms, { deviceId: '', label: 'x' }, HEADSET]))
      .toEqual([HEADSET])
  })
})

describe('why the picker is empty', () => {
  // Browsers report that an audioinput exists but withhold its identity until
  // access is granted. Reading that as "no microphone" told users with a working
  // microphone that they had none — and, worse, left the deviceId constraint
  // off, handing the choice back to the browser's remembered preference.
  const UNIDENTIFIED: AudioInputDevice = { deviceId: '', label: '', groupId: '' }

  it('TC-MIC-21: an unidentified device means permission, not absence', () => {
    expect(describeMicrophoneAvailability([UNIDENTIFIED])).toBe('permission_required')
  })

  it('TC-MIC-22: nothing enumerated at all really is no microphone', () => {
    expect(describeMicrophoneAvailability([])).toBe('none')
  })

  it('TC-MIC-23: one selectable device is enough to be ready', () => {
    expect(describeMicrophoneAvailability([HEADSET])).toBe('ready')
    expect(describeMicrophoneAvailability([UNIDENTIFIED, HEADSET])).toBe('ready')
  })

  it('TC-MIC-24: devices that are only ever filtered out still need permission', () => {
    // A lone Windows communications alias is unselectable for a different
    // reason, but the user-visible situation is the same: nothing to offer yet.
    expect(describeMicrophoneAvailability([{ deviceId: 'communications', label: '', groupId: '' }]))
      .toBe('permission_required')
  })
})

describe('which one gets used', () => {
  it('TC-MIC-04: prefers the OS default when nothing was chosen before', () => {
    // The reported problem: with no constraint at all, Chrome applies its own
    // remembered per-origin device instead of the machine's default.
    expect(resolvePreferredMicrophone([DEFAULT, BUILT_IN, HEADSET], null)).toBe(SYSTEM_DEFAULT_DEVICE_ID)
  })

  it('TC-MIC-05: honours a remembered choice', () => {
    expect(resolvePreferredMicrophone([DEFAULT, BUILT_IN, HEADSET], 'airpods')).toBe('airpods')
  })

  it('TC-MIC-06: falls back to the OS default when the remembered device is gone', () => {
    // Unplugging the headset must land on what the machine is set to, not on
    // whatever happens to be first in the list.
    expect(resolvePreferredMicrophone([DEFAULT, BUILT_IN], 'airpods')).toBe(SYSTEM_DEFAULT_DEVICE_ID)
  })

  it('TC-MIC-07: uses whatever exists when there is no default entry', () => {
    expect(resolvePreferredMicrophone([HEADSET], null)).toBe('airpods')
  })

  it('TC-MIC-08: reports no microphone rather than inventing one', () => {
    expect(resolvePreferredMicrophone([], null)).toBeNull()
  })
})

describe('labels', () => {
  it('TC-MIC-09: names the device behind the default', () => {
    expect(describeMicrophone({ deviceId: 'default', label: 'MacBook Pro Microphone' }, 0))
      .toBe('System default — MacBook Pro Microphone')
  })

  it('TC-MIC-10: does not repeat itself when the label already says default', () => {
    expect(describeMicrophone(DEFAULT, 0)).toBe('Default — MacBook Pro Microphone')
  })

  it('TC-MIC-11: still distinguishes devices before permission is granted', () => {
    // Browsers withhold labels until mic access is allowed.
    expect(describeMicrophone({ deviceId: 'default', label: '' }, 0)).toBe('System default microphone')
    expect(describeMicrophone({ deviceId: 'x', label: '' }, 1)).toBe('Microphone 2')
  })
})

describe('devices that record silence', () => {
  it('TC-MIC-12: recognises virtual audio drivers', () => {
    expect(isLikelyVirtualDevice(LOOPBACK)).toBe(true)
    expect(isLikelyVirtualDevice({ deviceId: 'a', label: 'Aggregate Device' })).toBe(true)
    expect(isLikelyVirtualDevice(BUILT_IN)).toBe(false)
  })

  it('TC-MIC-13: warns without blocking', () => {
    // Selecting one is sometimes deliberate; recording silence for an hour
    // without being told is not.
    expect(describeMicrophoneRisk(LOOPBACK)).toMatch(/virtual audio device/i)
    expect(describeMicrophoneRisk(BUILT_IN)).toBeNull()
    expect(describeMicrophoneRisk(undefined)).toBeNull()
  })
})

describe('the constraint handed to getUserMedia', () => {
  it('TC-MIC-14: pins the device exactly', () => {
    // `ideal` would silently capture a different microphone when the chosen one
    // is unplugged — the exact failure this module exists to end.
    expect(microphoneConstraint({ deviceId: 'airpods', echoCancellation: true }))
      .toMatchObject({ deviceId: { exact: 'airpods' } })
  })

  it('TC-MIC-15: omits the device when there is nothing to pin', () => {
    expect(microphoneConstraint({ deviceId: null, echoCancellation: true })).not.toHaveProperty('deviceId')
  })

  it('TC-MIC-16: turns echo cancellation off when system audio is mixed in', () => {
    // It would otherwise filter the meeting playing through the speakers out.
    expect(microphoneConstraint({ deviceId: 'default', echoCancellation: false }))
      .toMatchObject({ echoCancellation: false, noiseSuppression: true, autoGainControl: true })
  })
})

describe('failures', () => {
  const dom = (name: string, message = '') => {
    const error = new DOMException(message, name)
    return error
  }

  it('TC-MIC-17: only a missing device is worth retrying on the default', () => {
    // Retrying a permission denial or a busy microphone just fails twice.
    expect(isMissingDeviceError(dom('OverconstrainedError'))).toBe(true)
    expect(isMissingDeviceError(dom('NotFoundError'))).toBe(true)
    expect(isMissingDeviceError(dom('NotAllowedError'))).toBe(false)
    expect(isMissingDeviceError(dom('NotReadableError'))).toBe(false)
    expect(isMissingDeviceError(new Error('boom'))).toBe(false)
  })

  it('TC-MIC-18: says what the user can do about it', () => {
    expect(describeMicrophoneError(dom('NotAllowedError'))).toMatch(/permission/i)
    expect(describeMicrophoneError(dom('NotFoundError'))).toMatch(/no microphone found/i)
    expect(describeMicrophoneError(dom('NotReadableError'))).toMatch(/in use by another application/i)
  })

  it('TC-MIC-19: an unconstrainable device reads as no microphone, not as jargon', () => {
    // What the user sees when `exact` cannot be satisfied and the retry also
    // failed: there is no microphone, which is the actionable statement.
    expect(describeMicrophoneError(dom('OverconstrainedError'))).toMatch(/no microphone found/i)
  })

  it('TC-MIC-20: a non-DOMException still produces something readable', () => {
    expect(describeMicrophoneError(new Error('ECONNRESET'))).toBe('ECONNRESET')
    expect(describeMicrophoneError('weird')).toMatch(/could not start the microphone/i)
  })
})
