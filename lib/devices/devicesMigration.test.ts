import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const sql = readFileSync(join(__dirname, '../../supabase/migrations/20261121220000_agent_devices.sql'), 'utf8')
const source = (file: string) => readFileSync(join(__dirname, '../..', file), 'utf8')

describe('agent_devices migration (DEV-001, DEV-023)', () => {
  it('TC-DEV-MIG-01: additive and idempotent, service-role only, one active row per device key', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.agent_devices/)
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.device_enrollment_codes/)
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS agent_devices_active_public_key_idx[\s\S]*WHERE revoked_at IS NULL/)
    expect(sql).toMatch(/DROP CONSTRAINT IF EXISTS claw_agent_identities_kind_check/)
    expect(sql).toContain("'device'::text")
    for (const table of ['agent_devices', 'device_enrollment_codes']) {
      expect(sql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`)
      expect(sql).toContain(`REVOKE ALL ON TABLE public.${table} FROM PUBLIC, anon, authenticated`)
    }
    expect(sql).not.toMatch(/private_key|DROP TABLE(?! IF EXISTS)/i)
    // The older per-user companion_presence table is left as it is.
    expect(sql.replace(/^--.*$/gm, '')).not.toContain('companion_presence')
  })

  it('TC-DEV-014-01: nothing about machines is plan-gated', () => {
    for (const file of ['app/api/devices/route.ts', 'app/api/devices/enrollment-codes/route.ts', 'app/api/devices/heartbeat/route.ts', 'app/api/devices/mcp-key/route.ts', 'app/api/public/v1/devices/route.ts', 'companion/agents.js']) {
      expect(source(file)).not.toMatch(/canUse|resolveFreshBillingTier|UPGRADE_REQUIRED|planLock/)
    }
  })

  it('TC-DEV-023-SRC-01: the desktop offers the machine after the robot settles; the companion handles the offer before any panel work', () => {
    const launcher = source('electron/launchCompanion.js')
    expect(launcher).toMatch(/sync\(id, epoch\)\.then\(\(\) => offerMachine\(id, epoch\)\)/)
    expect(launcher).toMatch(/'\/api\/devices\/enrollment-codes'[\s\S]*'Sec-ScholarCal-Companion': '1'/)
    const main = source('companion/main.js')
    const enroll = main.indexOf("typeof payload?.enroll === 'string'")
    expect(enroll).toBeGreaterThan(0)
    expect(enroll).toBeLessThan(main.indexOf('if (payload?.disconnect)'))
    // Free keeps its greyed robot, which now also offers the machine items.
    expect(source('companion/locked-tray.js')).toContain("...require('./agents').menuItems()")
    expect(source('companion/controller.js')).toContain("...require('./agents').menuItems()")
  })

  it('TC-DEV-MIG-02: device_messages is additive, service-role only, and unique per target and message id', () => {
    const messages = readFileSync(join(__dirname, '../../supabase/migrations/20261121230000_device_messages.sql'), 'utf8')
    expect(messages).toMatch(/CREATE TABLE IF NOT EXISTS public\.device_messages/)
    expect(messages).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS device_messages_target_message_idx\s+ON public\.device_messages \(to_device_id, message_id\)/)
    expect(messages).toContain('ALTER TABLE public.device_messages ENABLE ROW LEVEL SECURITY')
    expect(messages).toContain('REVOKE ALL ON TABLE public.device_messages FROM PUBLIC, anon, authenticated')
    expect(messages.replace(/^--.*$/gm, '')).not.toMatch(/DROP /)
  })

  it('TC-DEV-027-SRC-01: the robot menu offers Message an agent on every plan, and the Add dialog comes to the front', () => {
    const agents = source('companion/agents.js')
    expect(agents).toContain("{ label: 'Message an agent…', click: () => this.openMessages() }")
    expect(agents).toMatch(/app\?\.focus\?\.\(\{ steal: true \}\)[\s\S]*Add this computer to your ScholarCal machines\?/)
    expect(agents).not.toMatch(/canUse|planLock|UPGRADE_REQUIRED/)
    // The window is a local page with no remote content and no inline script.
    expect(source('companion/message.html')).toContain("default-src 'none'; style-src 'self'; script-src 'self'")
    for (const file of ['app/api/devices/messages/route.ts', 'app/api/devices/messages/sync/route.ts', 'app/api/public/v1/devices/messages/route.ts']) {
      expect(source(file)).not.toMatch(/canUse|resolveFreshBillingTier|UPGRADE_REQUIRED/)
    }
  })
})
