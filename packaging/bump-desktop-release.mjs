#!/usr/bin/env node
// Sets lib/desktop/release.json after a desktop release is published (DSK-007).
//   node packaging/bump-desktop-release.mjs --version 1.2.0 [--minimum 1.1.0]
// `latest` only moves forward; `minimum` only when asked, and never past `latest`.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { compareVersions, parseVersion } from '../packages/scholarcal-desktop-cli/lib/core.mjs'

export const RELEASE_FILE = fileURLToPath(new URL('../lib/desktop/release.json', import.meta.url))

/**
 * @param {{ latest?: string, minimum?: string, notes?: string }} current
 * @param {{ version: string, minimum?: string }} options
 */
export function bumpRelease(current, { version, minimum }) {
  if (!parseVersion(version) || version.includes('-')) throw new Error(`Invalid release version: ${version}`)
  if (minimum !== undefined && (!parseVersion(minimum) || minimum.includes('-'))) throw new Error(`Invalid minimum: ${minimum}`)
  const next = { ...current }
  if (!parseVersion(next.latest) || compareVersions(version, next.latest) > 0) next.latest = version
  if (minimum !== undefined) {
    if (compareVersions(minimum, next.latest) > 0) throw new Error(`minimum ${minimum} is newer than latest ${next.latest}`)
    if (!parseVersion(next.minimum) || compareVersions(minimum, next.minimum) > 0) next.minimum = minimum
  }
  if (!parseVersion(next.minimum)) next.minimum = next.latest
  return next
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2)
  const arg = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  try {
    const current = JSON.parse(readFileSync(RELEASE_FILE, 'utf8'))
    const next = bumpRelease(current, { version: String(arg('--version') || '').replace(/^v/, ''), minimum: arg('--minimum') })
    writeFileSync(RELEASE_FILE, JSON.stringify(next, null, 2) + '\n')
    console.log(`release.json: latest ${next.latest}, minimum ${next.minimum}`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
