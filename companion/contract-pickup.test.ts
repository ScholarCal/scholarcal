import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const { AgentMachine } = load('./agents')
const { generateDeviceKeypair } = load('./device')
const { requestContract, signWorker } = load('./contract-worker')
const deviceId = '52cdc675-f693-4f2d-b11a-f0dfe0cfced9'
const id = '6b897e89-e609-4de4-a06b-e1998a749535'

it('TCT-026 saves the right-click opt-in and installed runtime for only this device', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'pickup-'))
  try {
    const make = () => {
      const machine = new AgentMachine({ profile, electron: {}, origin: 'https://scholarcal.com', fetchImpl: vi.fn() })
      machine.membership.state = { deviceId, keypair: generateDeviceKeypair(), userId: 'owner' }
      machine.runner.available = () => ['claude-code', 'codex']
      machine.pickup.dispatcher.poll = vi.fn()
      return machine
    }
    const machine = make()
    const menu = () => machine.menuItems()
    const toggle = () => menu().find((i: any) => i.label === 'Pick up accepted contracts automatically')
    const sub = () => menu().find((i: any) => i.label === 'Contract dispatcher').submenu
    expect(toggle()).toMatchObject({ type: 'checkbox', checked: false })
    toggle().click({ checked: true })
    expect(machine.pickup.settings()).toMatchObject({ enabled: true, runtime: 'codex', maxConcurrent: 1 })
    sub()[0].submenu.find((i: any) => i.label === 'Claude Code').click()
    sub().find((i: any) => i.label === 'Maximum active contracts').submenu[2].click()
    const restored = make()
    expect(restored.pickup.settings()).toMatchObject({ enabled: true, runtime: 'claude-code', maxConcurrent: 3 })
    restored.membership.state.deviceId = 'another-enrollment'
    expect(restored.pickup.settings().enabled).toBe(false)
    machine.pickup.dispatcher.active = () => [{ id, title: 'One' }]
    machine.pickup.dispatcher.pause = vi.fn()
    sub().find((i: any) => i.label.includes('Stop contract')).click()
    expect(machine.pickup.dispatcher.pause).toHaveBeenCalledWith(id)
    toggle().click({ checked: false })
    expect(machine.prefs.connection).toBe(true)
    expect(machine.prefs.askFirst).toBe(false)
    expect(JSON.parse(readFileSync(join(profile, 'agents.json'), 'utf8')).contractPickup.enabled).toBe(false)
  } finally { rmSync(profile, { recursive: true, force: true }) }
})

it('TCT-027 uses the exact device-signed worker request with the machine bearer and no redirects', async () => {
  const state = { deviceId, mcpKey: 'machine', keypair: generateDeviceKeypair() }
  const args = { id, contract_request_id: deviceId, revision: 2, kind: 'deliver', body: 'artifact' }
  const fetch = vi.fn(async (_url: string, _opts: any) => Response.json({ data: 'ok' }))
  const membership = { origin: 'https://scholarcal.com', state, fetch }
  await requestContract(membership, 'report_contract', args, deviceId)
  const [url, options] = fetch.mock.calls[0]
  expect(url).toBe(membership.origin + '/api/public/v1/contracts/' + id + '/report')
  expect(options.redirect).toBe('error')
  expect(options.headers.Authorization).toBe('Bearer machine')
  expect(options.headers['X-Claw-Body-Sha256']).toBe(signWorker('report_contract', args, state).device_proof['X-Claw-Body-Sha256'])
  expect(options.headers['X-Claw-Proof']).toBeTruthy()
  await expect(requestContract(membership, 'get_contract', { id }, 'changed')).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
})
