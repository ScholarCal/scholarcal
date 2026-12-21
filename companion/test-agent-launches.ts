import { ChildProcess } from 'node:child_process'
import { chmodSync, writeFileSync } from 'node:fs'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { resolve } from 'node:path'
import { afterAll, expect, vi } from 'vitest'

const fixtureAgents = new Set<string>()

export function writeFixtureAgent(file: string, script: string) {
  writeFileSync(file, '#!/bin/sh\n' + script)
  chmodSync(file, 0o755)
  fixtureAgents.add(resolve(file))
}

function requireFixtureAgent(file: string, args: unknown[]) {
  const isAgent = [file, ...args].some(arg => typeof arg === 'string' && (
    /--dangerously-(?:bypass-approvals-and-sandbox|skip-permissions)/.test(arg) ||
    /(?:^|[\\/\s"])(?:codex|claude)(?:\.(?:exe|cmd|bat|js))?(?:$|[\s"])/i.test(arg)
  ))
  if (isAgent && !fixtureAgents.has(file)) {
    throw new Error('Tests may only launch registered fixture agents')
  }
}

if (/[\\/]companion[\\/]/.test(expect.getState().testPath ?? '')) {
  // Intercept before the OS starts a process. Constraining PATH alone still
  // lets command discovery find host agents in other install directories.
  const prototype = ChildProcess.prototype as unknown as {
    spawn(options: { file: string; args: string[] }): number
  }
  const launch = prototype.spawn
  const guard = vi.spyOn(prototype, 'spawn').mockImplementation(function (this: ChildProcess, options) {
    requireFixtureAgent(options.file, options.args)
    return launch.call(this, options)
  })

  const syncMethods = ['spawnSync', 'execFileSync', 'execSync'] as const
  const childProcess = createRequire(import.meta.url)('node:child_process') as Record<
    typeof syncMethods[number], (file: string, ...args: unknown[]) => unknown
  >
  const syncGuards = syncMethods.map(method => {
    const launchSync = childProcess[method]
    return vi.spyOn(childProcess, method).mockImplementation((file, ...args) => {
      requireFixtureAgent(file, Array.isArray(args[0]) ? args[0] : [])
      return launchSync(file, ...args)
    })
  })
  syncBuiltinESMExports()

  afterAll(() => {
    guard.mockRestore()
    for (const syncGuard of syncGuards) syncGuard.mockRestore()
    syncBuiltinESMExports()
    fixtureAgents.clear()
  })
}
