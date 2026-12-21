import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const ROOT = process.cwd()
const failures = []

function fail(message) {
  failures.push(message)
}

async function validateRaster(relativePath, expected) {
  const absolutePath = path.join(ROOT, relativePath)
  try {
    const [metadata, file] = await Promise.all([
      sharp(absolutePath).metadata(),
      stat(absolutePath),
    ])

    if (metadata.width !== expected.width || metadata.height !== expected.height) {
      fail(
        `${relativePath}: expected ${expected.width}x${expected.height}, received ${metadata.width}x${metadata.height}`,
      )
    }
    if (expected.alpha !== undefined && metadata.hasAlpha !== expected.alpha) {
      fail(`${relativePath}: expected hasAlpha=${expected.alpha}, received ${metadata.hasAlpha}`)
    }
    if (expected.maxBytes && file.size > expected.maxBytes) {
      fail(`${relativePath}: ${file.size} bytes exceeds ${expected.maxBytes}`)
    }
  } catch (error) {
    fail(`${relativePath}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function validateAnimation(relativePath, expected) {
  const absolutePath = path.join(ROOT, relativePath)
  try {
    const metadata = await sharp(absolutePath, { animated: true }).metadata()
    if (metadata.width !== expected.width || metadata.pageHeight !== expected.height) {
      fail(
        `${relativePath}: expected animated frames at ${expected.width}x${expected.height}, received ${metadata.width}x${metadata.pageHeight}`,
      )
    }
    if (!metadata.pages || metadata.pages < expected.minFrames) {
      fail(`${relativePath}: expected at least ${expected.minFrames} frames, received ${metadata.pages ?? 0}`)
    }
    if (!metadata.hasAlpha) {
      fail(`${relativePath}: transparent animation alpha channel is missing`)
    }
  } catch (error) {
    fail(`${relativePath}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function alphaBounds(relativePath) {
  const absolutePath = path.join(ROOT, relativePath)
  const { data, info } = await sharp(absolutePath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  let minX = info.width
  let minY = info.height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const alpha = data[(y * info.width + x) * info.channels + 3]
      if (alpha < 16) continue
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }

  return { minX, minY, maxX, maxY, width: info.width, height: info.height }
}

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []

  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...await sourceFiles(absolute))
    else if (/\.(?:[cm]?[jt]sx?|json|webmanifest)$/.test(entry.name)) files.push(absolute)
  }

  return files
}

await Promise.all([
  validateRaster('public/images/brand/scholarcal-agent-orbit.png', {
    width: 1024,
    height: 1024,
    alpha: true,
  }),
  validateRaster('public/images/brand/scholarcal-agent-orbit-light.png', {
    width: 512,
    height: 512,
    alpha: true,
  }),
  validateRaster('public/images/brand/scholarcal-agent-orbit-dark.png', {
    width: 512,
    height: 512,
    alpha: true,
  }),
  validateRaster('public/images/brand/scholarcal-agent-orbit-mono.png', {
    width: 512,
    height: 512,
    alpha: true,
  }),
  validateAnimation('public/images/brand/scholarcal-agent-orbit-animated.webp', {
    width: 384,
    height: 384,
    minFrames: 44,
  }),
  validateAnimation('public/images/brand/scholarcal_logo.gif', {
    width: 384,
    height: 384,
    minFrames: 44,
  }),
  validateRaster('app/icon.png', { width: 32, height: 32, alpha: true }),
  validateRaster('app/apple-icon.png', { width: 180, height: 180, alpha: false }),
  validateRaster('public/icons/icon-192.png', { width: 192, height: 192, alpha: false }),
  validateRaster('public/icons/icon-512.png', { width: 512, height: 512, alpha: false }),
  validateRaster('public/icons/icon-maskable-192.png', { width: 192, height: 192, alpha: false }),
  validateRaster('public/icons/icon-maskable-512.png', { width: 512, height: 512, alpha: false }),
  validateRaster('mobile/assets/icon-only.png', { width: 1024, height: 1024, alpha: false }),
  validateRaster('mobile/assets/icon-foreground.png', { width: 1024, height: 1024, alpha: true }),
  validateRaster('mobile/assets/icon-background.png', { width: 1024, height: 1024, alpha: false }),
  validateRaster('mobile/assets/splash.png', { width: 2732, height: 2732, alpha: false }),
  validateRaster('mobile/assets/splash-dark.png', { width: 2732, height: 2732, alpha: false }),
  validateRaster('electron/build/icon.png', { width: 1024, height: 1024, alpha: true }),
  validateRaster('electron/build/icon-light.png', { width: 1024, height: 1024, alpha: true }),
  validateRaster('companion/build/icon.png', { width: 1024, height: 1024, alpha: true }),
  validateRaster('electron/build/icons/512x512.png', {
    width: 512,
    height: 512,
    alpha: true,
  }),
  validateRaster('extension/icons/icon-16.png', { width: 16, height: 16, alpha: true }),
  validateRaster('extension/icons/icon-32.png', { width: 32, height: 32, alpha: true }),
  validateRaster('extension/icons/icon-48.png', { width: 48, height: 48, alpha: true }),
  validateRaster('extension/icons/icon-128.png', { width: 128, height: 128, alpha: true }),
  validateRaster('public/images/brand/app-store/apple-icon-default.png', { width: 1024, height: 1024, alpha: false }),
  validateRaster('public/images/brand/app-store/apple-icon-dark.png', { width: 1024, height: 1024, alpha: false }),
  validateRaster('public/images/brand/app-store/google-play-icon.png', {
    width: 512,
    height: 512,
    alpha: false,
    maxBytes: 1024 * 1024,
  }),
  validateRaster('public/images/brand/scholarcal-social-card.png', {
    width: 1200,
    height: 630,
    alpha: false,
  }),
  validateRaster('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', {
    width: 1024,
    height: 1024,
    alpha: false,
  }),
  validateRaster('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-1024-dark.png', {
    width: 1024,
    height: 1024,
    alpha: false,
  }),
  validateRaster('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-1024-tinted.png', {
    width: 1024,
    height: 1024,
    alpha: true,
  }),
])

try {
  const bounds = await alphaBounds('mobile/assets/icon-foreground.png')
  const safeInset = Math.min(
    bounds.minX / bounds.width,
    bounds.minY / bounds.height,
    (bounds.width - 1 - bounds.maxX) / bounds.width,
    (bounds.height - 1 - bounds.maxY) / bounds.height,
  )
  if (safeInset < 0.09) {
    fail(`mobile adaptive foreground: source inset ${safeInset.toFixed(3)} is below 0.09`)
  }
} catch (error) {
  fail(`mobile adaptive foreground: ${error instanceof Error ? error.message : String(error)}`)
}

try {
  const bounds = await alphaBounds('public/images/brand/scholarcal-agent-orbit.png')
  const clearSpace = Math.min(
    bounds.minX / bounds.width,
    bounds.minY / bounds.height,
    (bounds.width - 1 - bounds.maxX) / bounds.width,
    (bounds.height - 1 - bounds.maxY) / bounds.height,
  )
  if (clearSpace < 0.025) {
    fail(`primary agent-orbit mark: clear space ${clearSpace.toFixed(3)} is below 0.025`)
  }
} catch (error) {
  fail(`primary agent-orbit mark: ${error instanceof Error ? error.message : String(error)}`)
}

try {
  const manifest = JSON.parse(
    await readFile(path.join(ROOT, 'public/manifest.webmanifest'), 'utf8'),
  )
  const purposes = new Set(manifest.icons?.map((icon) => icon.purpose))
  if (manifest.theme_color !== '#070B14' || manifest.background_color !== '#070B14') {
    fail('manifest: theme/background colors must be ScholarCal midnight #070B14')
  }
  if (!purposes.has('any') || !purposes.has('maskable')) {
    fail('manifest: dedicated any and maskable icon entries are required')
  }
} catch (error) {
  fail(`manifest: ${error instanceof Error ? error.message : String(error)}`)
}

try {
  const androidIcon = await readFile(
    path.join(ROOT, 'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml'),
    'utf8',
  )
  if (!androidIcon.includes('<monochrome>')) {
    fail('Android adaptive icon: monochrome layer is missing')
  }
  if (!androidIcon.includes('<background android:drawable="@mipmap/ic_launcher_background" />')) {
    fail('Android adaptive icon: background must be full bleed')
  }
} catch (error) {
  fail(`Android adaptive icon: ${error instanceof Error ? error.message : String(error)}`)
}

try {
  const runtimeFiles = [
    ...await sourceFiles(path.join(ROOT, 'app')),
    ...await sourceFiles(path.join(ROOT, 'src')),
  ]
  for (const file of runtimeFiles) {
    const contents = await readFile(file, 'utf8')
    if (contents.includes('/images/brand/scholarcal_logo.gif')) {
      fail(`${path.relative(ROOT, file)}: reference the shared BrandLogo instead of the compatibility GIF`)
    }
  }
} catch (error) {
  fail(`runtime logo reference scan: ${error instanceof Error ? error.message : String(error)}`)
}

if (failures.length > 0) {
  console.error('ScholarCal brand validation failed:')
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}

console.log('ScholarCal brand assets are valid across web, PWA, mobile, desktop, and extension')
