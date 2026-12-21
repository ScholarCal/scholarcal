import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * NTF-011: the Deno reminders-dispatch edge function delivers most production
 * reminders but cannot be imported under vitest (jsr:/npm: specifiers). Its
 * classification and settlement logic lives in _shared/pushTokenErrors.ts
 * (tested directly); this contract pins that the edge function actually uses
 * it, so the two senders cannot drift apart again. NTF-020's fallback to the
 * development gateway is pinned the same way.
 */
const source = readFileSync(
  path.resolve(__dirname, '../../supabase/functions/reminders-dispatch/index.ts'),
  'utf8',
)

describe('reminders-dispatch dead-token retirement (NTF-011)', () => {
  it('TC-NTF011-08: classifies APNs failures with the configured environment', () => {
    expect(source).toContain("from '../_shared/pushTokenErrors.ts'")
    expect(source).toMatch(/const environment = apnsEnvironment\(Deno\.env\.get\('APNS_ENVIRONMENT'\)\)/)
    // The shared sender classifies (classifyApnsFailure, tested directly) with
    // that environment; the edge function keeps no rules of its own.
    expect(source).toMatch(/disable_subscription: outcome\.failure\.retireToken/)
    expect(source).not.toMatch(/classifyApnsFailure\(/)
    expect(source).not.toMatch(/\['BadDeviceToken', 'DeviceTokenNotForTopic', 'Unregistered'\]/)
  })

  it('TC-NTF020-09: alert and Live Activity pushes both go through the shared development-gateway fallback', () => {
    const calls = source.match(/await sendApnsWithFallback\(\s*\(target\) => apnsRequest\(target, token, headers, body\),\s*environment,\s*\{ fallback: apnsSandboxFallbackEnabled\(Deno\.env\.get\('APNS_SANDBOX_FALLBACK'\)\) \},\s*\)/g) ?? []
    expect(calls).toHaveLength(2)
    // One place builds the gateway URL, from the shared host table.
    expect(source.match(/APNS_HOSTS\[target\]/g)).toHaveLength(1)
    expect(source).not.toMatch(/api\.(sandbox\.)?push\.apple\.com/)
    // A Live Activity token is retired only on the shared verdict.
    expect(source).toMatch(/return \{ ok: false, retireToken: outcome\.failure\.retireToken \}/)
  })

  it('TC-NTF011-09: classifies FCM failures with the shared rules', () => {
    expect(source).toMatch(/classifyFcmFailure\(response\.status, body\)/)
  })

  it('TC-NTF011-10: disables retired subscriptions and settles the job through summarizePushFanout', () => {
    expect(source).toMatch(/if \(result\.disable_subscription\) \{[\s\S]{0,400}\.update\(\{ enabled: false \}\)/)
    expect(source).toMatch(/summarizePushFanout\(results, permanentConfigurationFailure\)/)
    expect(source).not.toMatch(/allPermanent \? 'PUSH_SUBSCRIPTION_INVALID' : 'PUSH_PROVIDER_RETRYING'/)
  })
})
