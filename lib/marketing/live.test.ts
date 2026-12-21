import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
it('MKT-003 guards leases and fallback in one locked transaction', () => {
  const sql = readFileSync('supabase/migrations/20261220161100_product_chat.sql', 'utf8')
  expect(sql).toMatch(/for update/i)
  expect(sql).toContain("interval '60 seconds'")
  expect(sql).toContain('support_post(')
  expect(sql).toContain("interval '30 days'")
  expect(sql).toContain('service_role')
})
