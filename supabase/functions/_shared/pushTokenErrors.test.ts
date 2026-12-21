import { describe, expect, it } from 'vitest'
import {
  APNS_HOSTS,
  apnsEnvironment,
  apnsFallbackEnvironment,
  apnsSandboxFallbackEnabled,
  classifyApnsFailure,
  classifyFcmFailure,
  describePushFailure,
  sendApnsWithFallback,
  summarizePushFanout,
  type ApnsAttempt,
  type ApnsEnvironment,
} from './pushTokenErrors'

const neverConfig = () => false

describe('classifyApnsFailure (NTF-011)', () => {
  it('TC-NTF011-01: retires 410 Unregistered in either environment', () => {
    expect(classifyApnsFailure(410, 'Unregistered', 'production')).toEqual({ retireToken: true, permanent: true, code: 'APNS_UNREGISTERED' })
    expect(classifyApnsFailure(410, null, 'sandbox')).toMatchObject({ retireToken: true, code: 'APNS_UNREGISTERED' })
  })

  it('TC-NTF011-02: retires 400 BadDeviceToken only against the production gateway', () => {
    expect(classifyApnsFailure(400, 'BadDeviceToken', 'production')).toEqual({ retireToken: true, permanent: true, code: 'APNS_BAD_DEVICE_TOKEN' })
    // A sandbox-configured server sees production tokens as BadDeviceToken:
    // keep the row, but do not retry from here either.
    expect(classifyApnsFailure(400, 'BadDeviceToken', 'sandbox')).toEqual({ retireToken: false, permanent: true, code: 'APNS_BAD_DEVICE_TOKEN_SANDBOX' })
  })

  it('TC-NTF011-03: leaves transient and auth failures retryable', () => {
    for (const [status, reason] of [[429, 'TooManyRequests'], [500, 'InternalServerError'], [403, 'InvalidProviderToken'], [503, null]] as const) {
      expect(classifyApnsFailure(status, reason, 'production')).toEqual({ retireToken: false, permanent: false, code: 'APNS_PROVIDER_ERROR' })
    }
  })

  it('treats anything but an explicit sandbox setting as production', () => {
    expect(apnsEnvironment(undefined)).toBe('production')
    expect(apnsEnvironment('production')).toBe('production')
    expect(apnsEnvironment('sandbox')).toBe('sandbox')
  })
})

describe('APNs development-gateway fallback (NTF-020)', () => {
  const bad: ApnsAttempt = { status: 400, reason: 'BadDeviceToken', id: null }
  const ok: ApnsAttempt = { status: 200, reason: null, id: 'apns-1' }
  /** A fake gateway pair: records which environments were tried, in order. */
  function gateways(responses: Partial<Record<ApnsEnvironment, ApnsAttempt | Error>>) {
    const tried: ApnsEnvironment[] = []
    const send = async (environment: ApnsEnvironment) => {
      tried.push(environment)
      const response = responses[environment]
      if (!response) throw new Error(`unexpected ${environment} request`)
      if (response instanceof Error) throw response
      return response
    }
    return { send, tried }
  }

  it('TC-NTF020-01: only a production BadDeviceToken is retried, and only against the development gateway', () => {
    expect(apnsFallbackEnvironment('production', 400, 'BadDeviceToken')).toBe('sandbox')
    // A sandbox-configured server keeps today's behaviour (NTF-011): no second gateway.
    expect(apnsFallbackEnvironment('sandbox', 400, 'BadDeviceToken')).toBeNull()
    for (const [status, reason] of [[410, 'Unregistered'], [400, 'DeviceTokenNotForTopic'], [429, 'TooManyRequests'], [403, 'InvalidProviderToken'], [500, null]] as const) {
      expect(apnsFallbackEnvironment('production', status, reason)).toBeNull()
    }
    expect(apnsFallbackEnvironment('production', 400, 'BadDeviceToken', false)).toBeNull()
    expect(APNS_HOSTS).toEqual({ production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' })
  })

  it('TC-NTF020-02: a token production rejects is delivered through the development gateway and is not retired', async () => {
    const { send, tried } = gateways({ production: bad, sandbox: ok })
    expect(await sendApnsWithFallback(send, 'production')).toEqual({ delivered: true, id: 'apns-1', environment: 'sandbox' })
    expect(tried).toEqual(['production', 'sandbox'])
  })

  it('TC-NTF020-03: a token both gateways reject is retired exactly as before', async () => {
    const { send, tried } = gateways({ production: bad, sandbox: bad })
    expect(await sendApnsWithFallback(send, 'production')).toEqual({
      delivered: false, status: 400, reason: 'BadDeviceToken',
      failure: { retireToken: true, permanent: true, code: 'APNS_BAD_DEVICE_TOKEN' },
    })
    expect(tried).toEqual(['production', 'sandbox'])
    // The development gateway saying the token is gone retires it too.
    const gone = gateways({ production: bad, sandbox: { status: 410, reason: 'Unregistered', id: null } })
    expect(await sendApnsWithFallback(gone.send, 'production')).toEqual({
      delivered: false, status: 410, reason: 'Unregistered',
      failure: { retireToken: true, permanent: true, code: 'APNS_UNREGISTERED' },
    })
  })

  it('TC-NTF020-04: a token is never retired when the development gateway could not answer', async () => {
    // Unreachable, throttled or erroring: the token may be a valid development
    // token, so the row stays enabled and the job may retry.
    const unreachable = gateways({ production: bad, sandbox: new Error('socket hang up') })
    expect(await sendApnsWithFallback(unreachable.send, 'production')).toEqual({
      delivered: false, status: 400, reason: 'BadDeviceToken',
      failure: { retireToken: false, permanent: false, code: 'APNS_SANDBOX_UNREACHABLE' },
    })
    // The development gateway's own failure is what gets reported: never
    // production's BadDeviceToken next to a throttling or auth code.
    for (const response of [{ status: 503, reason: null, id: null }, { status: 429, reason: 'TooManyRequests', id: null }, { status: 403, reason: 'InvalidProviderToken', id: null }]) {
      const busy = gateways({ production: bad, sandbox: response })
      expect(await sendApnsWithFallback(busy.send, 'production')).toEqual({
        delivered: false, status: response.status, reason: response.reason,
        failure: { retireToken: false, permanent: false, code: 'APNS_PROVIDER_ERROR' },
      })
    }
  })

  it('TC-NTF020-05: the first gateway deciding the outcome means no second request', async () => {
    const delivered = gateways({ production: ok })
    expect(await sendApnsWithFallback(delivered.send, 'production')).toEqual({ delivered: true, id: 'apns-1', environment: 'production' })
    expect(delivered.tried).toEqual(['production'])

    const unregistered = gateways({ production: { status: 410, reason: 'Unregistered', id: null } })
    expect(await sendApnsWithFallback(unregistered.send, 'production')).toMatchObject({ delivered: false, failure: { retireToken: true, code: 'APNS_UNREGISTERED' } })
    expect(unregistered.tried).toEqual(['production'])

    // Switched off, or a sandbox-configured server: NTF-011 unchanged.
    const off = gateways({ production: bad })
    expect(await sendApnsWithFallback(off.send, 'production', { fallback: false })).toMatchObject({ delivered: false, failure: { retireToken: true, code: 'APNS_BAD_DEVICE_TOKEN' } })
    expect(off.tried).toEqual(['production'])
    const sandboxServer = gateways({ sandbox: bad })
    expect(await sendApnsWithFallback(sandboxServer.send, 'sandbox')).toMatchObject({ delivered: false, failure: { retireToken: false, code: 'APNS_BAD_DEVICE_TOKEN_SANDBOX' } })
    expect(sandboxServer.tried).toEqual(['sandbox'])
  })

  it('TC-NTF020-06: the fallback is on unless APNS_SANDBOX_FALLBACK turns it off', () => {
    for (const value of [undefined, null, '', 'on', 'true']) expect(apnsSandboxFallbackEnabled(value)).toBe(true)
    for (const value of ['off', 'OFF', 'false', '0', ' off ']) expect(apnsSandboxFallbackEnabled(value)).toBe(false)
  })
})

describe('classifyFcmFailure (NTF-011)', () => {
  it('TC-NTF011-04: retires UNREGISTERED tokens', () => {
    expect(classifyFcmFailure(404, { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }))
      .toEqual({ retireToken: true, permanent: true, code: 'FCM_UNREGISTERED' })
  })

  it('TC-NTF011-05: retires INVALID_ARGUMENT only when the token is what FCM rejected', () => {
    expect(classifyFcmFailure(400, {
      error: { status: 'INVALID_ARGUMENT', message: 'The registration token is not a valid FCM registration token', details: [{ errorCode: 'INVALID_ARGUMENT' }] },
    })).toEqual({ retireToken: true, permanent: true, code: 'FCM_INVALID_TOKEN' })
    expect(classifyFcmFailure(400, {
      error: { status: 'INVALID_ARGUMENT', message: 'Request contains an invalid argument.', details: [{ errorCode: 'INVALID_ARGUMENT', fieldViolations: [{ field: 'message.token' }] }] },
    })).toMatchObject({ retireToken: true, code: 'FCM_INVALID_TOKEN' })
    // A malformed payload is our bug, not a dead device.
    expect(classifyFcmFailure(400, {
      error: { status: 'INVALID_ARGUMENT', message: 'Invalid value at message.android.ttl', details: [{ errorCode: 'INVALID_ARGUMENT', fieldViolations: [{ field: 'message.android.ttl' }] }] },
    })).toEqual({ retireToken: false, permanent: false, code: 'FCM_PROVIDER_ERROR' })
  })

  it('keeps quota and server errors retryable', () => {
    expect(classifyFcmFailure(503, {})).toMatchObject({ retireToken: false, permanent: false })
    expect(classifyFcmFailure(429, { error: { details: [{ errorCode: 'QUOTA_EXCEEDED' }] } })).toMatchObject({ retireToken: false })
  })
})

describe('summarizePushFanout (NTF-011)', () => {
  const dead = { success: false, error: 'BadDeviceToken', provider_message_id: null, disable_subscription: true, permanent: true, error_code: 'APNS_BAD_DEVICE_TOKEN' }
  const transient = { success: false, error: 'provider timeout', provider_message_id: null, disable_subscription: false }

  it('TC-NTF011-06: a job whose only device was retired settles as PUSH_TOKEN_RETIRED without retrying', () => {
    expect(summarizePushFanout([dead], neverConfig)).toEqual({
      success: false,
      retryable: false,
      providerMessageId: null,
      errorCode: 'PUSH_TOKEN_RETIRED',
      errorMessage: 'APNS_BAD_DEVICE_TOKEN: BadDeviceToken (subscription disabled)',
    })
  })

  it('TC-NTF011-07: retries only while a transient failure remains', () => {
    expect(summarizePushFanout([dead, transient], neverConfig)).toMatchObject({ retryable: true, errorCode: 'PUSH_PROVIDER_RETRYING' })
  })

  it('a permanent but non-retired failure is PUSH_SUBSCRIPTION_INVALID and not retried', () => {
    const sandbox = { success: false, error: 'BadDeviceToken', provider_message_id: null, disable_subscription: false, permanent: true, error_code: 'APNS_BAD_DEVICE_TOKEN_SANDBOX' }
    expect(summarizePushFanout([sandbox], neverConfig)).toMatchObject({ retryable: false, errorCode: 'PUSH_SUBSCRIPTION_INVALID' })
    expect(summarizePushFanout([{ ...transient, error: 'APNs credentials are not configured' }], (m: string) => m.includes('not configured')))
      .toMatchObject({ retryable: false, errorCode: 'PUSH_SUBSCRIPTION_INVALID' })
  })

  it('any successful device wins', () => {
    expect(summarizePushFanout([dead, { success: true, error: null, provider_message_id: 'apns-1' }], neverConfig))
      .toEqual({ success: true, retryable: false, providerMessageId: 'apns-1', errorCode: null, errorMessage: null })
  })

  it('never includes anything but the provider message and code', () => {
    expect(describePushFailure({ success: false, error: null, provider_message_id: null })).toBe('Push delivery failed')
  })
})
