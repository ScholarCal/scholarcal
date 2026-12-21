#!/usr/bin/env node

import { execFileSync } from 'node:child_process'

const minimum = {
  macOS: [15, 6],
  xcode: [26, 0],
  swift: [6, 2],
  iosSdk: [26, 0],
}

function run(command, args = []) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  } catch (error) {
    const detail = error?.stderr?.toString().trim()
    throw new Error(detail || `Unable to run ${command}`)
  }
}

function parseVersion(value, label) {
  const match = value.match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/)
  if (!match) {
    throw new Error(`Could not determine ${label} version from: ${value}`)
  }

  return [
    Number(match[1]),
    Number(match[2] ?? 0),
    Number(match[3] ?? 0),
  ]
}

function isAtLeast(actual, required) {
  const length = Math.max(actual.length, required.length)
  for (let index = 0; index < length; index += 1) {
    const actualPart = actual[index] ?? 0
    const requiredPart = required[index] ?? 0
    if (actualPart !== requiredPart) return actualPart > requiredPart
  }
  return true
}

function formatVersion(version) {
  return version.join('.')
}

function fail(message) {
  console.error(`\nScholarCal Apple toolchain preflight failed:\n\n${message}\n`)
  console.error(
    "Capacitor 8's SwiftPM framework is built with Xcode 26 / Swift 6.2. " +
      'Using Xcode 16 produces misleading errors in SharePlugin, StatusBarPlugin, and other plugins.\n',
  )
  console.error(
    'Upgrade macOS and Xcode, select the new Xcode with xcode-select, then rerun npm run mobile:doctor:ios.\n',
  )
  process.exit(1)
}

if (process.platform !== 'darwin') {
  fail('- iOS and Mac App Store builds must run on macOS.')
}

try {
  const macOSRaw = run('sw_vers', ['-productVersion'])
  const xcodeRaw = run('xcodebuild', ['-version'])
  const swiftRaw = run('xcrun', ['swift', '--version'])
  const iosSdkRaw = run('xcrun', ['--sdk', 'iphoneos', '--show-sdk-version'])

  const actual = {
    macOS: parseVersion(macOSRaw, 'macOS'),
    xcode: parseVersion(xcodeRaw.match(/^Xcode\s+(.+)$/m)?.[1] ?? xcodeRaw, 'Xcode'),
    swift: parseVersion(
      swiftRaw.match(/Apple Swift version\s+([^\s]+)/)?.[1] ?? swiftRaw,
      'Swift',
    ),
    iosSdk: parseVersion(iosSdkRaw, 'iOS SDK'),
  }

  const errors = []
  if (!isAtLeast(actual.macOS, minimum.macOS)) {
    errors.push(
      `- macOS ${formatVersion(actual.macOS)} is installed; macOS ${formatVersion(minimum.macOS)} or newer is required for Xcode 26.`,
    )
  }
  if (!isAtLeast(actual.xcode, minimum.xcode)) {
    errors.push(
      `- Xcode ${formatVersion(actual.xcode)} is selected; Xcode ${formatVersion(minimum.xcode)} or newer is required.`,
    )
  }
  if (!isAtLeast(actual.swift, minimum.swift)) {
    errors.push(
      `- Swift ${formatVersion(actual.swift)} is selected; Swift ${formatVersion(minimum.swift)} or newer is required.`,
    )
  }
  if (!isAtLeast(actual.iosSdk, minimum.iosSdk)) {
    errors.push(
      `- The iOS ${formatVersion(actual.iosSdk)} SDK is selected; the iOS ${formatVersion(minimum.iosSdk)} SDK or newer is required.`,
    )
  }

  if (errors.length > 0) fail(errors.join('\n'))

  console.log(
    [
      'ScholarCal Apple toolchain is ready:',
      `macOS ${formatVersion(actual.macOS)}`,
      `Xcode ${formatVersion(actual.xcode)}`,
      `Swift ${formatVersion(actual.swift)}`,
      `iOS SDK ${formatVersion(actual.iosSdk)}`,
    ].join(' '),
  )
} catch (error) {
  fail(`- ${error instanceof Error ? error.message : String(error)}`)
}
