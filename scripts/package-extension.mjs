#!/usr/bin/env node

import { createHash } from 'node:crypto'
import {
  chmod,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const extensionRoot = path.join(projectRoot, 'extension')
const releaseRoot = path.join(projectRoot, 'dist', 'extensions')
const fixedTimestamp = new Date('1980-01-01T00:00:00.000Z')
const args = new Set(process.argv.slice(2))
const supportedArgs = new Set(['--check'])

for (const arg of args) {
  if (!supportedArgs.has(arg)) {
    throw new Error(`Unknown argument: ${arg}`)
  }
}

const checkOnly = args.has('--check')
const allowedSourceDirectories = new Set([
  'background',
  'content-scripts',
  'icons',
  'popup',
  'shared',
  'sidepanel',
])
const allowedReleaseExtensions = new Set(['.css', '.html', '.js', '.png', '.svg', '.webp', '.woff2'])
const requiredReleaseFiles = [
  'background.js',
  'background/config.js',
  'background/workspace-api.js',
  'content-scripts/calendar-model.js',
  'content-scripts/canvas.js',
  'content-scripts/overlay.css',
  'icons/icon-16.png',
  'icons/icon-32.png',
  'icons/icon-48.png',
  'icons/icon-128.png',
  'icons/brand-mark.png',
  'popup/popup.css',
  'popup/popup.html',
  'popup/popup.js',
  'shared/note-document.js',
  'sidepanel/index.html',
  'sidepanel/appearance.js',
  'sidepanel/backgrounds/forest.webp',
  'sidepanel/backgrounds/lake.webp',
  'sidepanel/microphone.html',
  'sidepanel/microphone.js',
  'sidepanel/notes-workspace.css',
  'sidepanel/notes-workspace.js',
  'sidepanel/recorder.css',
  'sidepanel/recorder.js',
  'sidepanel/sidepanel.css',
  'sidepanel/sidepanel.js',
  'sidepanel/workspace-model.js',
  'sidepanel/workspace.css',
  'sidepanel/workspace.js',
]

function invariant(condition, message) {
  if (!condition) throw new Error(message)
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'))
}

function parseHttpsOrigin(value, label, expectedHostname) {
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`${label} must be a valid URL origin.`)
  }
  invariant(parsed.protocol === 'https:', `${label} must use HTTPS.`)
  invariant(parsed.origin === value, `${label} must not include a path, query, hash, or trailing slash.`)
  if (expectedHostname) {
    invariant(parsed.hostname === expectedHostname, `${label} must use ${expectedHostname}.`)
  }
  return parsed.origin
}

function productionManifest(source, appOrigin, supabaseOrigin) {
  const manifest = structuredClone(source)
  const canvasMatch = 'https://*.instructure.com/*'

  manifest.host_permissions = [
    `${appOrigin}/*`,
    `${supabaseOrigin}/*`,
  ]
  manifest.content_scripts = (manifest.content_scripts || []).map((entry) => ({
    ...entry,
    matches: (entry.matches || []).map((match) => (
      match === '*://*.instructure.com/*' ? canvasMatch : match
    )),
  }))
  manifest.web_accessible_resources = (manifest.web_accessible_resources || []).map((entry) => ({
    ...entry,
    matches: (entry.matches || []).map((match) => (
      match === '*://*.instructure.com/*' ? canvasMatch : match
    )),
  }))
  manifest.externally_connectable = { matches: [`${appOrigin}/*`] }

  return manifest
}

function collectStringValues(value, result = []) {
  if (typeof value === 'string') result.push(value)
  if (Array.isArray(value)) {
    for (const item of value) collectStringValues(item, result)
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectStringValues(item, result)
  }
  return result
}

function validateManifest(manifest, appOrigin, supabaseOrigin) {
  invariant(manifest.manifest_version === 3, 'The Chrome Web Store release must use Manifest V3.')
  invariant(typeof manifest.name === 'string' && manifest.name.trim(), 'The manifest must include a name.')
  invariant(
    /^\d+(?:\.\d+){0,3}$/.test(manifest.version),
    'The manifest version must contain one to four dot-separated integers.',
  )
  invariant(
    typeof manifest.description === 'string' && manifest.description.length <= 132,
    'The manifest description is required and cannot exceed 132 characters.',
  )

  const expectedPermissions = ['activeTab', 'alarms', 'scripting', 'sidePanel', 'storage']
  const actualPermissions = [...(manifest.permissions || [])].sort()
  invariant(
    JSON.stringify(actualPermissions) === JSON.stringify(expectedPermissions),
    `Unexpected extension permissions: ${actualPermissions.join(', ')}`,
  )

  const expectedHosts = [
    `${appOrigin}/*`,
    `${supabaseOrigin}/*`,
  ].sort()
  const actualHosts = [...(manifest.host_permissions || [])].sort()
  invariant(
    JSON.stringify(actualHosts) === JSON.stringify(expectedHosts),
    `Unexpected production host permissions: ${actualHosts.join(', ')}`,
  )
  invariant(
    JSON.stringify(manifest.externally_connectable?.matches) === JSON.stringify([`${appOrigin}/*`]),
    'Only the production ScholarCal site may connect to the published extension.',
  )
  invariant(
    manifest.content_scripts?.some((entry) => entry.matches?.includes('https://*.instructure.com/*')),
    'The production content script must target HTTPS Canvas pages.',
  )

  const manifestStrings = collectStringValues(manifest)
  const forbiddenManifestValue = manifestStrings.find((value) => (
    /(?:localhost|127\.0\.0\.1|0\.0\.0\.0)/i.test(value)
    || /^http:\/\//i.test(value)
    || value.includes('*://*.instructure.com')
  ))
  invariant(!forbiddenManifestValue, `Forbidden development URL in production manifest: ${forbiddenManifestValue}`)
  invariant(!('key' in manifest), 'Never package a private or development extension key in manifest.json.')
  invariant(!('update_url' in manifest), 'Chrome Web Store releases must not include a custom update_url.')
}

async function walk(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
    const absolutePath = path.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...await walk(absolutePath, relativePath))
    if (entry.isFile()) files.push(relativePath)
  }
  return files
}

function isReleaseSource(relativePath) {
  if (relativePath === 'background.js') return true
  if (relativePath === 'background/config.production.js') return false
  const [topLevel] = relativePath.split('/')
  if (!allowedSourceDirectories.has(topLevel)) return false
  if (!allowedReleaseExtensions.has(path.extname(relativePath).toLowerCase())) return false
  if (/(?:^|\/)(?:test|tests|__tests__|fixtures?)(?:\/|$)/i.test(relativePath)) return false
  if (/\.(?:spec|test)\.[^.]+$/i.test(relativePath)) return false
  return true
}

function productionBackground(source, appOrigin) {
  const pattern = /const SCHOLARCAL_BASE_INPUT = (['"])([^'"]+)\1;/g
  const matches = [...source.matchAll(pattern)]
  invariant(matches.length === 1, 'background.js must define exactly one SCHOLARCAL_BASE_INPUT string.')

  const configuredValue = matches[0][2]
  invariant(
    configuredValue === 'scholarcal.com' || configuredValue === appOrigin,
    `background.js is configured for an unsafe or development origin: ${configuredValue}`,
  )
  return source
    .replace(pattern, `const SCHOLARCAL_BASE_INPUT = '${appOrigin}';`)
    .split('\n')
    .filter((line) => !line.includes('For local development') && !line.includes('Bare scholarcal.com'))
    .join('\n')
}

function assertNoReleaseSecrets(relativePath, contents) {
  const forbiddenNames = /(?:^|\/)(?:\.env(?:\..*)?|credentials?(?:\..*)?|secrets?(?:\..*)?|.*\.(?:key|p8|pem|p12|map))$/i
  invariant(!forbiddenNames.test(relativePath), `Forbidden credential or debug file: ${relativePath}`)
  invariant(!/(?:^|\/)(?:node_modules|debug|coverage)(?:\/|$)/i.test(relativePath), `Forbidden release directory: ${relativePath}`)

  if (!/\.(?:css|html|js|json|svg)$/i.test(relativePath)) return
  const text = contents.toString('utf8')
  const secretPatterns = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\b(?:sk_live_|sk_test_|rk_live_|sb_secret_|ghp_|github_pat_)[A-Za-z0-9_-]{12,}\b/,
    /\bAIza[0-9A-Za-z_-]{30,}\b/,
  ]
  for (const pattern of secretPatterns) {
    invariant(!pattern.test(text), `Possible credential found in ${relativePath}.`)
  }
  invariant(
    !/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?/i.test(text),
    `Local development origin found in production file ${relativePath}.`,
  )
  invariant(!/\bconsole\.(?:debug|log)\s*\(/.test(text), `Debug logging found in ${relativePath}.`)
  invariant(!/\/\/[#@]\s*sourceMappingURL=/i.test(text), `Source map reference found in ${relativePath}.`)
  invariant(!/\bdebugger\s*;/i.test(text), `Debugger statement found in ${relativePath}.`)
  invariant(!/<script\b[^>]*\bsrc\s*=\s*['"]https?:\/\//i.test(text), `Remote script found in ${relativePath}.`)
  invariant(!/\beval\s*\(/.test(text), `eval() is forbidden in Chrome Web Store code (${relativePath}).`)
  invariant(!/\bnew\s+Function\s*\(/.test(text), `new Function() is forbidden in Chrome Web Store code (${relativePath}).`)
}

function resolveReleaseReference(fromPath, reference) {
  const normalized = path.posix.normalize(path.posix.join(path.posix.dirname(fromPath), reference))
  invariant(!normalized.startsWith('../'), `Reference escapes the extension root: ${fromPath} -> ${reference}`)
  return normalized.replace(/^\.\//, '')
}

function validateLocalReferences(files) {
  const paths = new Set(files.map((file) => file.relativePath))
  for (const file of files) {
    if (file.relativePath.endsWith('.html')) {
      const html = file.contents.toString('utf8')
      const references = [...html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)\s*=\s*['"]([^'"]+)['"]/gi)]
      for (const [, reference] of references) {
        if (/^(?:https?:|data:|#)/i.test(reference)) continue
        const resolved = resolveReleaseReference(file.relativePath, reference)
        invariant(paths.has(resolved), `Missing HTML dependency: ${file.relativePath} -> ${resolved}`)
      }
    }

    if (file.relativePath.endsWith('.js')) {
      const javascript = file.contents.toString('utf8')
      const imports = [
        ...javascript.matchAll(/\bfrom\s*['"](\.[^'"]+)['"]/g),
        ...javascript.matchAll(/\bimport\s*['"](\.[^'"]+)['"]/g),
      ]
      for (const [, reference] of imports) {
        const resolved = resolveReleaseReference(file.relativePath, reference)
        invariant(paths.has(resolved), `Missing JavaScript dependency: ${file.relativePath} -> ${resolved}`)
      }
    }
  }
}

function manifestFileReferences(manifest) {
  return [
    manifest.background?.service_worker,
    manifest.side_panel?.default_path,
    manifest.action?.default_popup,
    ...Object.values(manifest.action?.default_icon || {}),
    ...Object.values(manifest.icons || {}),
    ...(manifest.content_scripts || []).flatMap((entry) => [...(entry.js || []), ...(entry.css || [])]),
    ...(manifest.web_accessible_resources || []).flatMap((entry) => entry.resources || []),
  ].filter(Boolean)
}

function validatePngIcon(relativePath, contents) {
  const sizeMatch = relativePath.match(/^icons\/icon-(\d+)\.png$/)
  if (!sizeMatch) return
  invariant(contents.length >= 24, `Invalid PNG icon: ${relativePath}`)
  invariant(contents.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), `Invalid PNG signature: ${relativePath}`)
  const expectedSize = Number(sizeMatch[1])
  invariant(
    contents.readUInt32BE(16) === expectedSize && contents.readUInt32BE(20) === expectedSize,
    `${relativePath} must be ${expectedSize}x${expectedSize}px.`,
  )
}

function validateJavascriptSyntax(absolutePath, relativePath) {
  const result = spawnSync(process.execPath, ['--check', absolutePath], { encoding: 'utf8' })
  invariant(result.status === 0, `JavaScript syntax check failed for ${relativePath}:\n${result.stderr || result.stdout}`)
}

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1)
  }
  return value >>> 0
})

function crc32(contents) {
  let value = 0xffffffff
  for (const byte of contents) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8)
  return (value ^ 0xffffffff) >>> 0
}

function createZip(files) {
  const localRecords = []
  const centralRecords = []
  let localOffset = 0
  const dosTime = 0
  const dosDate = 33 // 1980-01-01, the earliest date representable by ZIP.

  for (const file of files) {
    const name = Buffer.from(file.relativePath, 'utf8')
    const contents = file.contents
    const checksum = crc32(contents)
    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0x0800, 6)
    localHeader.writeUInt16LE(0, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(contents.length, 18)
    localHeader.writeUInt32LE(contents.length, 22)
    localHeader.writeUInt16LE(name.length, 26)
    localHeader.writeUInt16LE(0, 28)
    localRecords.push(localHeader, name, contents)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(0x0314, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0x0800, 8)
    centralHeader.writeUInt16LE(0, 10)
    centralHeader.writeUInt16LE(dosTime, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(contents.length, 20)
    centralHeader.writeUInt32LE(contents.length, 24)
    centralHeader.writeUInt16LE(name.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE((0o100644 * 0x10000) >>> 0, 38)
    centralHeader.writeUInt32LE(localOffset, 42)
    centralRecords.push(centralHeader, name)

    localOffset += localHeader.length + name.length + contents.length
  }

  const centralDirectory = Buffer.concat(centralRecords)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralDirectory.length, 12)
  end.writeUInt32LE(localOffset, 16)
  end.writeUInt16LE(0, 20)

  return Buffer.concat([...localRecords, centralDirectory, end])
}

async function main() {
  const releaseConfig = await readJson(path.join(extensionRoot, 'release.config.json'))
  const appOrigin = parseHttpsOrigin(releaseConfig.appOrigin, 'appOrigin', 'scholarcal.com')
  const supabaseOrigin = parseHttpsOrigin(releaseConfig.supabaseOrigin, 'supabaseOrigin')
  invariant(
    new URL(supabaseOrigin).hostname.endsWith('.supabase.co'),
    'supabaseOrigin must be a project-specific *.supabase.co origin.',
  )
  invariant(!new URL(supabaseOrigin).hostname.startsWith('*.'), 'supabaseOrigin cannot use a wildcard.')
  const productionConfigSource = await readFile(
    path.join(extensionRoot, 'background', 'config.production.js'),
    'utf8',
  )
  invariant(
    productionConfigSource.includes(`const PRODUCTION_ORIGIN = '${appOrigin}';`),
    'background/config.production.js must match release.config.json appOrigin.',
  )
  invariant(
    productionConfigSource.includes(`const SCHOLARCAL_SUPABASE_ORIGIN = '${supabaseOrigin}';`),
    'background/config.production.js must match release.config.json supabaseOrigin.',
  )

  const sourceManifest = await readJson(path.join(extensionRoot, 'manifest.json'))
  const manifest = productionManifest(sourceManifest, appOrigin, supabaseOrigin)
  validateManifest(manifest, appOrigin, supabaseOrigin)

  const version = manifest.version
  const artifactName = `scholarcal-chrome-v${version}`
  const stagingRoot = path.join(releaseRoot, `${artifactName}-unpacked`)
  const archivePath = path.join(releaseRoot, `${artifactName}.zip`)
  const checksumPath = `${archivePath}.sha256`
  await mkdir(releaseRoot, { recursive: true })
  await rm(stagingRoot, { recursive: true, force: true })
  if (!checkOnly) {
    await rm(archivePath, { force: true })
    await rm(checksumPath, { force: true })
  }
  await mkdir(stagingRoot, { recursive: true })

  const sourceFiles = (await walk(extensionRoot)).filter(isReleaseSource).sort()
  const releaseFiles = []
  for (const relativePath of sourceFiles) {
    const sourcePath = path.join(extensionRoot, relativePath)
    let contents = relativePath === 'background/config.js'
      ? await readFile(path.join(extensionRoot, 'background', 'config.production.js'))
      : await readFile(sourcePath)
    if (relativePath === 'background.js') {
      contents = Buffer.from(productionBackground(contents.toString('utf8'), appOrigin))
    }
    assertNoReleaseSecrets(relativePath, contents)
    validatePngIcon(relativePath, contents)
    releaseFiles.push({ relativePath, contents })
  }

  const manifestContents = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)
  releaseFiles.push({ relativePath: 'manifest.json', contents: manifestContents })
  releaseFiles.sort((left, right) => left.relativePath.localeCompare(right.relativePath, 'en'))

  const filePaths = new Set(releaseFiles.map((file) => file.relativePath))
  for (const requiredFile of requiredReleaseFiles) {
    invariant(filePaths.has(requiredFile), `Required release file is missing: ${requiredFile}`)
  }
  for (const referencedFile of manifestFileReferences(manifest)) {
    invariant(filePaths.has(referencedFile), `Manifest references a missing file: ${referencedFile}`)
  }
  validateLocalReferences(releaseFiles)

  for (const file of releaseFiles) {
    const destination = path.join(stagingRoot, file.relativePath)
    await mkdir(path.dirname(destination), { recursive: true })
    await writeFile(destination, file.contents)
    await chmod(destination, 0o644)
    await utimes(destination, fixedTimestamp, fixedTimestamp)
    if (file.relativePath.endsWith('.js')) validateJavascriptSyntax(destination, file.relativePath)
  }

  const configuredBackground = (await readFile(path.join(stagingRoot, 'background.js'), 'utf8'))
  invariant(
    configuredBackground.includes(`const SCHOLARCAL_BASE_INPUT = '${appOrigin}';`),
    'The staged service worker is not configured for the canonical production origin.',
  )

  console.log('ScholarCal Chrome extension release validation passed.')
  console.log(`Version: ${version}`)
  console.log(`Files: ${releaseFiles.length}`)
  console.log(`App origin: ${appOrigin}`)
  console.log(`Supabase origin: ${supabaseOrigin}`)
  console.log(`Unpacked: ${path.relative(projectRoot, stagingRoot)}`)

  if (checkOnly) return

  const archive = createZip(releaseFiles)
  await writeFile(archivePath, archive)
  const checksum = createHash('sha256').update(archive).digest('hex')
  await writeFile(checksumPath, `${checksum}  ${path.basename(archivePath)}\n`)
  const archiveStat = await stat(archivePath)
  console.log(`Archive: ${path.relative(projectRoot, archivePath)}`)
  console.log(`Bytes: ${archiveStat.size}`)
  console.log(`SHA-256: ${checksum}`)
}

main().catch((error) => {
  console.error(`Extension release failed: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 1
})
