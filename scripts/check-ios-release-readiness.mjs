#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = process.cwd()
const expectedProducts = {
  VITE_APPLE_IAP_PRO_MONTHLY: 'com.scholarcal.pro.monthly',
  VITE_APPLE_IAP_PRO_ANNUAL: 'com.scholarcal.pro.annual',
  VITE_APPLE_IAP_MAX_MONTHLY: 'com.scholarcal.max.monthly',
  VITE_APPLE_IAP_MAX_ANNUAL: 'com.scholarcal.max.annual',
}

function fail(message) {
  console.error(`\nScholarCal iOS release check failed:\n- ${message}\n`)
  process.exit(1)
}

function run(command, args) {
  console.log(`\n> ${command} ${args.join(' ')}`)
  execFileSync(command, args, { cwd: root, stdio: 'inherit' })
}

for (const [name, expected] of Object.entries(expectedProducts)) {
  if (process.env[name] !== expected) {
    fail(`${name} must equal ${expected}`)
  }
}

const supabaseUrl = process.env.VITE_SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
  ?? process.env.VITE_SUPABASE_ANON_KEY
  ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
if (!supabaseUrl?.startsWith('https://') || !supabaseKey) {
  fail('the mobile Supabase URL and public key must be configured')
}
if (process.env.VITE_API_URL && process.env.VITE_API_URL.replace(/\/$/, '') !== 'https://scholarcal.com') {
  fail('VITE_API_URL must target https://scholarcal.com for a TestFlight archive')
}

const capacitorConfig = readFileSync(join(root, 'capacitor.config.ts'), 'utf8')
if (!capacitorConfig.includes("appId: 'com.scholarcal.app'")) fail('Capacitor appId is not com.scholarcal.app')

const privacyManifest = readFileSync(join(root, 'ios/App/App/PrivacyInfo.xcprivacy'), 'utf8')
if (!privacyManifest.includes('<key>NSPrivacyTracking</key>\n\t<false/>')) {
  fail('the iOS privacy manifest must explicitly disable tracking')
}

const project = readFileSync(join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8')
for (const setting of [
  'APS_ENVIRONMENT = production;',
  'DEVELOPMENT_TEAM = KC39RL5C7W;',
  'PRODUCT_BUNDLE_IDENTIFIER = com.scholarcal.app;',
  'TARGETED_DEVICE_FAMILY = "1,2";',
]) {
  if (!project.includes(setting)) fail(`the Xcode Release project is missing ${setting}`)
}

// A duplicate CFBundleVersion is rejected by App Store Connect on upload, after
// the whole archive has been built and sent. ExportOptions.plist sets
// manageAppVersionAndBuildNumber = false, so nothing corrects it automatically —
// this gate is the only thing that can catch it before the upload.
const versions = [...project.matchAll(/CURRENT_PROJECT_VERSION = ([^;]+);/g)].map((match) => match[1].trim())
const marketing = [...project.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map((match) => match[1].trim())
if (versions.length === 0 || marketing.length === 0) {
  fail('the Xcode project declares no CURRENT_PROJECT_VERSION or MARKETING_VERSION')
}
if (new Set(versions).size !== 1 || new Set(marketing).size !== 1) {
  fail(`Debug and Release disagree on the version: builds ${versions.join('/')}, marketing ${marketing.join('/')}`)
}
if (!/^\d+$/.test(versions[0])) {
  fail(`CURRENT_PROJECT_VERSION must be a whole number, found "${versions[0]}"`)
}
console.log(`\nVersion ${marketing[0]} build ${versions[0]} — confirm this build number has never been uploaded.`)

const derivedData = mkdtempSync(join(tmpdir(), 'scholarcal-ios-release-'))
try {
  run('npm', ['run', 'mobile:doctor:ios'])
  run('npm', ['run', 'mobile:typecheck'])
  run('npx', ['vitest', 'run', 'mobile', 'lib/native', 'lib/billing', 'app/api/billing/app-store'])
  run('npm', ['run', 'mobile:build'])
  run('npx', ['cap', 'sync', 'ios'])
  run('plutil', ['-lint', 'ios/App/App/PrivacyInfo.xcprivacy'])
  run('xcodebuild', [
    '-project', 'ios/App/App.xcodeproj',
    '-scheme', 'App',
    '-configuration', 'Release',
    '-sdk', 'iphonesimulator',
    '-destination', 'generic/platform=iOS Simulator',
    '-derivedDataPath', derivedData,
    'CODE_SIGNING_ALLOWED=NO',
    'build',
  ])
} finally {
  rmSync(derivedData, { recursive: true, force: true })
}

console.log('\nScholarCal iOS release check passed.')
console.log('Signing identities, provisioning, a physical-device run, archive validation, and upload are verified separately in Xcode.')
