#!/usr/bin/env node
// Renders winget manifests (schema 1.6.0) for the ScholarCal Windows installer (DSK-006).
//
//   node packaging/winget/generate-manifest.mjs --version 1.2.0 --exe dist/ScholarCal-Setup-1.2.0.exe --out out/winget
//
// Writes manifests/s/ScholarCal/ScholarCal/<version>/ScholarCal.ScholarCal{,.installer,.locale.en-US}.yaml.
// Submitting them to microsoft/winget-pkgs is a manual pull request (e.g. `wingetcreate submit`).
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PACKAGE_ID = 'ScholarCal.ScholarCal'
export const DEFAULT_FEED = 'https://scholarcal.com/api/desktop/feed'
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const SHA256 = /^[0-9A-Fa-f]{64}$/
const SCHEMA = '1.6.0'

export function installerFileName(version) {
  return `ScholarCal-Setup-${version}.exe`
}

/** @param {{ version: string, sha256: string, feedUrl?: string, releaseDate?: string }} options */
export function renderWingetManifests({ version, sha256, feedUrl = DEFAULT_FEED, releaseDate }) {
  if (!SEMVER.test(String(version))) throw new Error(`Invalid version: ${version}`)
  if (!SHA256.test(String(sha256))) throw new Error(`Invalid sha256: ${sha256}`)
  if (releaseDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) throw new Error(`Invalid release date: ${releaseDate}`)
  const feed = new URL(feedUrl)
  if (feed.protocol !== 'https:') throw new Error(`Invalid feed URL: ${feedUrl}`)
  const url = `${feedUrl.replace(/\/+$/, '')}/${installerFileName(version)}`
  const hash = sha256.toUpperCase()
  const header = kind => `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${kind}.${SCHEMA}.schema.json\n`
  const dir = `manifests/s/ScholarCal/ScholarCal/${version}`
  // The multi-arch NSIS installer carries both builds, so both entries share it.
  const installers = ['x64', 'arm64'].map(arch => `  - Architecture: ${arch}
    InstallerUrl: ${url}
    InstallerSha256: ${hash}
`).join('')
  return {
    [`${dir}/${PACKAGE_ID}.yaml`]: `${header('version')}PackageIdentifier: ${PACKAGE_ID}
PackageVersion: ${version}
DefaultLocale: en-US
ManifestType: version
ManifestVersion: ${SCHEMA}
`,
    [`${dir}/${PACKAGE_ID}.installer.yaml`]: `${header('installer')}PackageIdentifier: ${PACKAGE_ID}
PackageVersion: ${version}
InstallerType: nullsoft
Scope: user
InstallModes:
  - interactive
  - silent
InstallerSwitches:
  Silent: /S
  SilentWithProgress: /S
UpgradeBehavior: install
${releaseDate ? `ReleaseDate: ${releaseDate}\n` : ''}Installers:
${installers}ManifestType: installer
ManifestVersion: ${SCHEMA}
`,
    [`${dir}/${PACKAGE_ID}.locale.en-US.yaml`]: `${header('defaultLocale')}PackageIdentifier: ${PACKAGE_ID}
PackageVersion: ${version}
PackageLocale: en-US
Publisher: ScholarCal
PublisherUrl: https://scholarcal.com/
PackageName: ScholarCal
PackageUrl: https://scholarcal.com/download
License: Proprietary
ShortDescription: Calendar, meeting recorder and desktop companion.
Moniker: scholarcal
Tags:
  - calendar
  - productivity
  - meetings
ManifestType: defaultLocale
ManifestVersion: ${SCHEMA}
`,
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const args = {}
    const argv = process.argv.slice(2)
    for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1]
    const version = String(args.version || '').replace(/^v/, '')
    const sha256 = args.sha256 || createHash('sha256').update(readFileSync(args.exe)).digest('hex')
    const files = renderWingetManifests({ version, sha256, feedUrl: args.feed || DEFAULT_FEED, releaseDate: args.date })
    for (const [name, content] of Object.entries(files)) {
      const target = join(args.out || '.', name)
      mkdirSync(join(target, '..'), { recursive: true })
      writeFileSync(target, content)
      console.log(target)
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
