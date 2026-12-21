import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const ROOT = process.cwd()
const HUMAN_ANIMATION_SOURCE_PATH = path.join(
  ROOT,
  'docs/brand/sources/scholarcal-human-orbit-fade.gif',
)
const HUMAN_STATIC_SOURCE_PATH = path.join(
  ROOT,
  'docs/brand/sources/scholarcal-human-orbit-static.png',
)
const HUMAN_ANIMATION_FRAME = { left: 210, top: 25, width: 400, height: 400 }
const HUMAN_STATIC_FRAME = { left: 920, top: 328, width: 1152, height: 1152 }
const ANIMATION_SIZE = 384
const BLACK_KEY_START = 0.025
const BLACK_KEY_BLEND = 0.075
const STATIC_BLACK_KEY_START = 0.005
const STATIC_BLACK_KEY_BLEND = 0.025

const palette = {
  midnight: '#070B14',
  surface: '#0D1324',
  surfaceBlue: '#111A33',
  blue: '#4F8CFF',
  purple: '#8B5CF6',
  white: '#F7F8FC',
  muted: '#9CA6B8',
}

const outputDirectories = [
  'public/icons',
  'public/images/brand',
  'public/images/brand/app-store',
  'mobile/assets',
  'electron/build',
  'electron/build/icons',
  'extension/icons',
].map((directory) => path.join(ROOT, directory))

await Promise.all(outputDirectories.map((directory) => mkdir(directory, { recursive: true })))

function extractBlackKeyedFrame(
  data,
  info,
  frame,
  pageTop = 0,
  keyStart = BLACK_KEY_START,
  keyBlend = BLACK_KEY_BLEND,
) {
  const { left, top, width, height } = frame
  const output = Buffer.alloc(width * height * 4)

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sourceOffset = (
        (((pageTop + top + y) * info.width) + left + x) * info.channels
      )
      const outputOffset = (y * width + x) * 4
      const red = data[sourceOffset]
      const green = data[sourceOffset + 1]
      const blue = data[sourceOffset + 2]
      const sourceAlpha = data[sourceOffset + 3]
      const distanceFromBlack = Math.hypot(red, green, blue) / (Math.sqrt(3) * 255)
      const keyOpacity = Math.max(
        0,
        Math.min(1, (distanceFromBlack - keyStart) / keyBlend),
      )

      output[outputOffset] = red
      output[outputOffset + 1] = green
      output[outputOffset + 2] = blue
      output[outputOffset + 3] = Math.round(sourceAlpha * keyOpacity)
    }
  }

  return output
}

/**
 * The animator's fade export was composited over pure black. Restore alpha
 * without redrawing any frame, crop away the video canvas, and retain the
 * original 20 fps timing. The soft key prevents a dark fringe on light UI.
 */
async function prepareHumanMark(sourcePath) {
  const image = sharp(sourcePath, { animated: true })
  const metadata = await image.metadata()
  const { data, info } = await image
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  const pageHeight = info.pageHeight ?? metadata.pageHeight
  const pages = info.pages ?? metadata.pages
  if (!pageHeight || !pages) throw new Error('Human logo source is not animated')

  const { width, height } = HUMAN_ANIMATION_FRAME
  const frames = []

  for (let page = 0; page < pages; page += 1) {
    const frame = extractBlackKeyedFrame(
      data,
      info,
      HUMAN_ANIMATION_FRAME,
      page * pageHeight,
    )

    const frameImage = sharp(frame, { raw: { width, height, channels: 4 } })
    frames.push(await frameImage
      .resize(ANIMATION_SIZE, ANIMATION_SIZE, { kernel: sharp.kernel.lanczos3 })
      .png({ compressionLevel: 9, adaptiveFiltering: true })
      .toBuffer())
  }

  return {
    frames,
    delays: metadata.delay ?? Array(pages).fill(50),
  }
}

const humanMark = await prepareHumanMark(HUMAN_ANIMATION_SOURCE_PATH)

async function prepareHumanStaticMark(sourcePath) {
  const { data, info } = await sharp(sourcePath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const { width, height } = HUMAN_STATIC_FRAME
  const frame = extractBlackKeyedFrame(
    data,
    info,
    HUMAN_STATIC_FRAME,
    0,
    STATIC_BLACK_KEY_START,
    STATIC_BLACK_KEY_BLEND,
  )

  return sharp(frame, { raw: { width, height, channels: 4 } })
    .resize(1024, 1024, { kernel: sharp.kernel.lanczos3 })
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer()
}

const masterMark = await prepareHumanStaticMark(HUMAN_STATIC_SOURCE_PATH)

function backgroundSvg(width, height, variant = 'default') {
  const isDark = variant === 'dark'
  const start = isDark ? '#05070D' : palette.surfaceBlue
  const end = isDark ? palette.midnight : palette.surface

  return Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <defs>
        <linearGradient id="base" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="${start}"/>
          <stop offset="0.55" stop-color="${end}"/>
          <stop offset="1" stop-color="#10112A"/>
        </linearGradient>
        <radialGradient id="blueGlow" cx="0" cy="0" r="1" gradientTransform="translate(${width * 0.2} ${height * 0.14}) rotate(45) scale(${width * 0.72})">
          <stop stop-color="${palette.blue}" stop-opacity="${isDark ? 0.18 : 0.25}"/>
          <stop offset="1" stop-color="${palette.blue}" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="purpleGlow" cx="0" cy="0" r="1" gradientTransform="translate(${width * 0.86} ${height * 0.86}) rotate(225) scale(${width * 0.7})">
          <stop stop-color="${palette.purple}" stop-opacity="${isDark ? 0.17 : 0.22}"/>
          <stop offset="1" stop-color="${palette.purple}" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#base)"/>
      <rect width="${width}" height="${height}" fill="url(#blueGlow)"/>
      <rect width="${width}" height="${height}" fill="url(#purpleGlow)"/>
    </svg>
  `)
}

async function resizedMark(size) {
  return sharp(masterMark).resize(size, size).png().toBuffer()
}

async function writeTransparentMark(size, outputPath) {
  await sharp(masterMark)
    .resize(size, size)
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(outputPath)
}

async function monochromeMark(size, color) {
  const mark = await resizedMark(size)
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: color,
    },
  })
    .composite([{ input: mark, blend: 'dest-in' }])
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer()
}

async function writeSquareIcon({
  size,
  outputPath,
  markScale = 0.72,
  variant = 'default',
  transparentCorners = false,
}) {
  const markSize = Math.round(size * markScale)
  const offset = Math.round((size - markSize) / 2)
  const mark = await resizedMark(markSize)
  let background = backgroundSvg(size, size, variant)

  if (transparentCorners) {
    const radius = Math.round(size * 0.22)
    const roundedMask = Buffer.from(`
      <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
        <rect width="${size}" height="${size}" rx="${radius}" fill="#fff"/>
      </svg>
    `)
    background = await sharp(background)
      .ensureAlpha()
      .composite([{ input: roundedMask, blend: 'dest-in' }])
      .png()
      .toBuffer()
  }

  const image = sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  }).composite([
    { input: background, left: 0, top: 0 },
    { input: mark, left: offset, top: offset },
  ])

  if (!transparentCorners) image.removeAlpha()

  await image.png({ compressionLevel: 9, adaptiveFiltering: true }).toFile(outputPath)
}

async function writeAdaptiveForeground(outputPath) {
  const size = 1024
  const markSize = 760
  const offset = Math.round((size - markSize) / 2)
  const mark = await resizedMark(markSize)

  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: mark, left: offset, top: offset }])
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(outputPath)
}

async function writeSplash(outputPath, variant = 'dark') {
  const size = 2732
  const markSize = 660
  const mark = await resizedMark(markSize)
  const offset = Math.round((size - markSize) / 2)

  await sharp(backgroundSvg(size, size, variant))
    .composite([{ input: mark, left: offset, top: offset }])
    .removeAlpha()
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(outputPath)
}

async function writeSocialCard(outputPath) {
  const width = 1200
  const height = 630
  const markSize = 184
  const mark = await resizedMark(markSize)
  const copy = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <style>
        .brand { font-family: "Avenir Next", "Segoe UI", sans-serif; font-size: 48px; font-weight: 700; letter-spacing: -1.5px; fill: ${palette.white}; }
        .tagline { font-family: "Avenir Next", "Segoe UI", sans-serif; font-size: 72px; font-weight: 650; letter-spacing: -3px; fill: ${palette.white}; }
        .support { font-family: Inter, "Segoe UI", sans-serif; font-size: 27px; font-weight: 450; fill: ${palette.muted}; }
      </style>
      <text x="282" y="182" class="brand">ScholarCal</text>
      <text x="82" y="364" class="tagline">The smartest calendar</text>
      <text x="82" y="440" class="tagline">on the block.</text>
      <text x="84" y="510" class="support">One calm place for every calendar, commitment, and agent.</text>
      <rect x="84" y="551" width="120" height="5" rx="2.5" fill="${palette.blue}"/>
      <rect x="204" y="551" width="72" height="5" rx="2.5" fill="${palette.purple}"/>
    </svg>
  `)

  await sharp(backgroundSvg(width, height, 'dark'))
    .composite([
      { input: mark, left: 82, top: 72 },
      { input: copy, left: 0, top: 0 },
    ])
    .removeAlpha()
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(outputPath)
}

async function writeAnimatedMarks(webpPath, gifPath) {
  await sharp(humanMark.frames, { join: { animated: true } })
    .webp({
      quality: 90,
      alphaQuality: 100,
      effort: 6,
      loop: 0,
      delay: humanMark.delays,
      minSize: true,
    })
    .toFile(webpPath)

  await sharp(humanMark.frames, { join: { animated: true } })
    .gif({
      colours: 256,
      effort: 8,
      dither: 0.75,
      loop: 0,
      delay: humanMark.delays,
      interFrameMaxError: 1,
    })
    .toFile(gifPath)
}

const colorMarkPath = path.join(ROOT, 'public/images/brand/scholarcal-agent-orbit.png')
const animatedMarkPath = path.join(
  ROOT,
  'public/images/brand/scholarcal-agent-orbit-animated.webp',
)

await Promise.all([
  writeTransparentMark(1024, colorMarkPath),
  monochromeMark(512, palette.white).then((image) =>
    sharp(image).toFile(path.join(ROOT, 'public/images/brand/scholarcal-agent-orbit-light.png'))),
  monochromeMark(512, palette.midnight).then((image) =>
    sharp(image).toFile(path.join(ROOT, 'public/images/brand/scholarcal-agent-orbit-dark.png'))),
  monochromeMark(512, '#000000').then((image) =>
    sharp(image).toFile(path.join(ROOT, 'public/images/brand/scholarcal-agent-orbit-mono.png'))),
  writeAnimatedMarks(
    animatedMarkPath,
    path.join(ROOT, 'public/images/brand/scholarcal_logo.gif'),
  ),
  writeTransparentMark(32, path.join(ROOT, 'app/icon.png')),
  writeSquareIcon({
    size: 180,
    outputPath: path.join(ROOT, 'app/apple-icon.png'),
  }),
  writeSquareIcon({
    size: 192,
    outputPath: path.join(ROOT, 'public/icons/icon-192.png'),
  }),
  writeSquareIcon({
    size: 512,
    outputPath: path.join(ROOT, 'public/icons/icon-512.png'),
  }),
  writeSquareIcon({
    size: 192,
    outputPath: path.join(ROOT, 'public/icons/icon-maskable-192.png'),
    markScale: 0.62,
  }),
  writeSquareIcon({
    size: 512,
    outputPath: path.join(ROOT, 'public/icons/icon-maskable-512.png'),
    markScale: 0.62,
  }),
  writeSquareIcon({
    size: 1024,
    outputPath: path.join(ROOT, 'mobile/assets/icon-only.png'),
  }),
  writeAdaptiveForeground(path.join(ROOT, 'mobile/assets/icon-foreground.png')),
  sharp(backgroundSvg(1024, 1024, 'default'))
    .removeAlpha()
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(path.join(ROOT, 'mobile/assets/icon-background.png')),
  writeSplash(path.join(ROOT, 'mobile/assets/splash.png'), 'default'),
  writeSplash(path.join(ROOT, 'mobile/assets/splash-dark.png'), 'dark'),
  // The desktop (electron/build) and companion app icons are generated by
  // scripts/generateAppIcons.mjs (black/white variants, BRD-ICON-001).
  ...[16, 32, 48, 128].map((size) => writeSquareIcon({
    size,
    outputPath: path.join(ROOT, `extension/icons/icon-${size}.png`),
    transparentCorners: true,
  })),
  writeSquareIcon({
    size: 1024,
    outputPath: path.join(ROOT, 'public/images/brand/app-store/apple-icon-default.png'),
  }),
  writeSquareIcon({
    size: 1024,
    outputPath: path.join(ROOT, 'public/images/brand/app-store/apple-icon-dark.png'),
    variant: 'dark',
  }),
  writeSquareIcon({
    size: 512,
    outputPath: path.join(ROOT, 'public/images/brand/app-store/google-play-icon.png'),
  }),
  writeSocialCard(path.join(ROOT, 'public/images/brand/scholarcal-social-card.png')),
])

console.log(
  "Generated ScholarCal exports from the human animator's static and fade sources",
)
