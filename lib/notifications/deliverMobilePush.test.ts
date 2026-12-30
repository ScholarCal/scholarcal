import { describe, expect, it, vi } from 'vitest'
import {
  buildApnsPayload,
  buildFcmMessage,
  deliverApnsPush,
  deliverFcmPush,
  isPermanentApnsFailure,
  isPermanentFcmFailure,
} from './deliverMobilePush'

const payload = {
  title: 'Event soon',
  body: 'Chemistry starts in 10 minutes',
  data: {
    url: '/calendar',
    event_id: 'event-1',
    deep_link: 'scholarcal://invitations/invitation-1',
    nested: { source: 'reminder' },
  },
}

describe('native push payloads', () => {
  it('builds APNs alert and deep-link data', () => {
    expect(buildApnsPayload(payload)).toEqual({
      aps: expect.objectContaining({
        alert: { title: payload.title, body: payload.body },
        sound: 'default',
      }),
      data: payload.data,
    })
  })

  it('builds an FCM v1 message with string-valued data', () => {
    expect(buildFcmMessage('device-token', payload)).toEqual(expect.objectContaining({
      message: expect.objectContaining({
        token: 'device-token',
        notification: { title: payload.title, body: payload.body },
        data: {
          url: '/calendar',
          event_id: 'event-1',
          deep_link: 'scholarcal://invitations/invitation-1',
          nested: JSON.stringify({ source: 'reminder' }),
        },
      }),
    }))
  })

  it('uses the durable queue identity as the native-provider collapse key', () => {
    const withJob = { ...payload, data: { ...payload.data, notification_job_id: 'job-123' } }
    expect(buildFcmMessage('device-token', withJob)).toEqual(expect.objectContaining({
      message: expect.objectContaining({
        android: expect.objectContaining({ collapse_key: 'job-123' }),
        apns: expect.objectContaining({ headers: { 'apns-collapse-id': 'job-123' } }),
      }),
    }))
  })
})

describe('native push delivery', () => {
  it('NTF-027: only device jobs collapse by thread on APNs', async () => {
    const request = vi.fn().mockResolvedValue({ status: 200, headers: {}, body: '' })
    for (const kind of ['device_job', 'event_reminder']) {
      const data = { kind, thread_id: 'thread-1', notification_job_id: 'queue-1' }
      await deliverApnsPush('phone', { ...payload, data }, { authorization: 'test', topic: 'test', request })
    }
    expect(request.mock.calls.map(call => call[2]['apns-collapse-id'])).toEqual(['thread-1', 'queue-1'])
  })

  it('delivers APNs over the injected HTTP/2 transport', async () => {
    const request = vi.fn().mockResolvedValue({
      status: 200,
      headers: { 'apns-id': 'apns-message-1' },
      body: '',
    })

    const result = await deliverApnsPush('a'.repeat(64), payload, {
      authorization: 'signed-jwt',
      topic: 'com.scholarcal.app',
      environment: 'production',
      request,
    })

    expect(result).toEqual({
      success: true,
      provider_message_id: 'apns-message-1',
      error: null,
      disable_subscription: false,
    })
    expect(request).toHaveBeenCalledWith(
      'https://api.push.apple.com',
      `/3/device/${'a'.repeat(64)}`,
      expect.objectContaining({ 'apns-topic': 'com.scholarcal.app' }),
      expect.any(String),
    )
  })

  it('TC-MP-01: selects the APNs sandbox only when explicitly configured', async () => {
    const request = vi.fn().mockResolvedValue({ status: 200, headers: {}, body: '' })

    await deliverApnsPush('a'.repeat(64), payload, {
      authorization: 'signed-jwt',
      topic: 'com.scholarcal.app',
      environment: 'sandbox',
      request,
    })

    expect(request).toHaveBeenCalledWith(
      'https://api.sandbox.push.apple.com',
      expect.any(String),
      expect.any(Object),
      expect.any(String),
    )
  })

  it('disables an APNs token reported as unregistered', async () => {
    const result = await deliverApnsPush('a'.repeat(64), payload, {
      authorization: 'signed-jwt',
      topic: 'com.scholarcal.app',
      request: async () => ({ status: 410, headers: {}, body: JSON.stringify({ reason: 'Unregistered' }) }),
    })
    expect(result.disable_subscription).toBe(true)
    expect(isPermanentApnsFailure(400, 'TooManyRequests')).toBe(false)
  })

  it('TC-NTF011-11: retires a BadDeviceToken from the production gateway with a clear code', async () => {
    const result = await deliverApnsPush('a'.repeat(64), payload, {
      authorization: 'signed-jwt',
      topic: 'com.scholarcal.app',
      environment: 'production',
      request: async () => ({ status: 400, headers: {}, body: JSON.stringify({ reason: 'BadDeviceToken' }) }),
    })
    expect(result).toMatchObject({ success: false, error: 'BadDeviceToken', disable_subscription: true, permanent: true, error_code: 'APNS_BAD_DEVICE_TOKEN' })
  })

  it('TC-NTF020-07: a development-build token rejected by production is delivered through the development gateway', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ status: 400, headers: {}, body: JSON.stringify({ reason: 'BadDeviceToken' }) })
      .mockResolvedValueOnce({ status: 200, headers: { 'apns-id': 'apns-dev-1' }, body: '' })
    const result = await deliverApnsPush('a'.repeat(64), payload, {
      authorization: 'signed-jwt',
      topic: 'com.scholarcal.app',
      environment: 'production',
      request,
    })
    expect(result).toEqual({ success: true, provider_message_id: 'apns-dev-1', error: null, disable_subscription: false })
    expect(request.mock.calls.map((call) => call[0])).toEqual(['https://api.push.apple.com', 'https://api.sandbox.push.apple.com'])
    // Same device path, headers and body on both gateways.
    expect(request.mock.calls[1].slice(1)).toEqual(request.mock.calls[0].slice(1))
  })

  it('TC-NTF020-08: with the fallback off, or the development gateway unreachable, NTF-011 decides', async () => {
    const off = vi.fn().mockResolvedValue({ status: 400, headers: {}, body: JSON.stringify({ reason: 'BadDeviceToken' }) })
    const retired = await deliverApnsPush('a'.repeat(64), payload, {
      authorization: 'signed-jwt', topic: 'com.scholarcal.app', environment: 'production', sandboxFallback: false, request: off,
    })
    expect(retired).toMatchObject({ success: false, disable_subscription: true, error_code: 'APNS_BAD_DEVICE_TOKEN' })
    expect(off).toHaveBeenCalledTimes(1)

    const unreachable = vi.fn()
      .mockResolvedValueOnce({ status: 400, headers: {}, body: JSON.stringify({ reason: 'BadDeviceToken' }) })
      .mockRejectedValueOnce(new Error('APNs delivery timed out'))
    const kept = await deliverApnsPush('a'.repeat(64), payload, {
      authorization: 'signed-jwt', topic: 'com.scholarcal.app', environment: 'production', request: unreachable,
    })
    expect(kept).toMatchObject({ success: false, disable_subscription: false, permanent: false, error_code: 'APNS_SANDBOX_UNREACHABLE' })

    // A development-gateway failure is reported as itself, not as production's BadDeviceToken.
    const throttled = vi.fn()
      .mockResolvedValueOnce({ status: 400, headers: {}, body: JSON.stringify({ reason: 'BadDeviceToken' }) })
      .mockResolvedValueOnce({ status: 429, headers: {}, body: JSON.stringify({ reason: 'TooManyRequests' }) })
    const busy = await deliverApnsPush('a'.repeat(64), payload, {
      authorization: 'signed-jwt', topic: 'com.scholarcal.app', environment: 'production', request: throttled,
    })
    expect(busy).toMatchObject({ success: false, error: 'TooManyRequests', disable_subscription: false, permanent: false, error_code: 'APNS_PROVIDER_ERROR' })
  })

  it('TC-NTF011-12: keeps the row but stops retrying a BadDeviceToken from the sandbox gateway', async () => {
    const result = await deliverApnsPush('a'.repeat(64), payload, {
      authorization: 'signed-jwt',
      topic: 'com.scholarcal.app',
      environment: 'sandbox',
      request: async () => ({ status: 400, headers: {}, body: JSON.stringify({ reason: 'BadDeviceToken' }) }),
    })
    expect(result).toMatchObject({ disable_subscription: false, permanent: true, error_code: 'APNS_BAD_DEVICE_TOKEN_SANDBOX' })
    expect(isPermanentApnsFailure(400, 'BadDeviceToken', 'sandbox')).toBe(false)
    expect(isPermanentApnsFailure(400, 'BadDeviceToken')).toBe(true)
  })

  it('TC-NTF011-13: retires an FCM token rejected as INVALID_ARGUMENT', async () => {
    const responseBody = {
      error: {
        code: 400,
        status: 'INVALID_ARGUMENT',
        message: 'The registration token is not a valid FCM registration token',
        details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'INVALID_ARGUMENT' }],
      },
    }
    const result = await deliverFcmPush('bad-token', payload, {
      accessToken: 'oauth-token',
      projectId: 'scholarcal-prod',
      fetch: async () => new Response(JSON.stringify(responseBody), { status: 400 }),
    })
    expect(result).toMatchObject({ disable_subscription: true, permanent: true, error_code: 'FCM_INVALID_TOKEN' })
  })

  it('delivers through the FCM HTTP v1 endpoint', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ name: 'projects/p/messages/1' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))

    const result = await deliverFcmPush('fcm-token', payload, {
      accessToken: 'oauth-token',
      projectId: 'scholarcal-prod',
      fetch: fetchImpl,
    })

    expect(result.success).toBe(true)
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://fcm.googleapis.com/v1/projects/scholarcal-prod/messages:send',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('disables tokens FCM reports as unregistered', async () => {
    const responseBody = {
      error: {
        status: 'NOT_FOUND',
        message: 'Requested entity was not found.',
        details: [{ errorCode: 'UNREGISTERED' }],
      },
    }
    const result = await deliverFcmPush('old-token', payload, {
      accessToken: 'oauth-token',
      projectId: 'scholarcal-prod',
      fetch: async () => new Response(JSON.stringify(responseBody), { status: 404 }),
    })

    expect(result.disable_subscription).toBe(true)
    expect(result.error_code).toBe('FCM_UNREGISTERED')
    expect(isPermanentFcmFailure(503, {})).toBe(false)
  })
})
