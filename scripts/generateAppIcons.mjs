#!/usr/bin/env node
// Generates the iOS and macOS app icons from the production mark (BRD-ICON-001).
//
//   node scripts/generateAppIcons.mjs
//
// iOS (AppIcon.appiconset, iOS 18 appearances):
//   Any/light  -> AppIcon-512@2x.png       white background, full-colour mark
//   Dark       -> AppIcon-1024-dark.png    pure black background
//   Tinted     -> AppIcon-1024-tinted.png  monochrome mark on transparent
// macOS (Electron desktop app and the companion; macOS draws no mask, so the
// icon carries its own rounded square on Apple's 1024 grid: 824 px body,
// 100 px margin, 185 px corner radius):
//   electron/build/icon.png, companion/build/icon.png      black (the default)
//   electron/build/icon-light.png                         white (light variant)
//   electron/build/icons/512x512.png                      Linux, black
// Windows Store: node scripts/generateAppIcons.mjs --windows-store
// Previews: docs/brand/icons/*.png
//
// The mark is cut from the highest-resolution source (the animator's still,
// 1152 px frame) with the same black key as scripts/generate-brand-assets.mjs,
// trimmed to its visible pixels, then scaled so its larger side fills MARK_FILL
// of the icon body and centred on its own bounding box (not the source canvas).
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const ROOT = process.cwd()
const SOURCE = path.join(ROOT, 'docs/brand/sources/scholarcal-human-orbit-static.png')
const SOURCE_FRAME = { left: 920, top: 328, width: 1152, height: 1152 }
const KEY_START = 0.005
const KEY_BLEND = 0.025

export const ICON_SIZE = 1024
/** Share of the icon body the mark's larger side fills (as large as the safe area allows). */
export const MARK_FILL = 0.86
export const MAC_BODY = { inset: 100, size: 824, radius: 185 }
const BLACK = '#000000'
const WHITE = '#FFFFFF'

const IOS_DIR = 'ios/App/App/Assets.xcassets/AppIcon.appiconset'
export const OUTPUTS = {
  iosLight: `${IOS_DIR}/AppIcon-512@2x.png`,
  iosDark: `${IOS_DIR}/AppIcon-1024-dark.png`,
  iosTinted: `${IOS_DIR}/AppIcon-1024-tinted.png`,
  macDark: 'electron/build/icon.png',
  macLight: 'electron/build/icon-light.png',
  linux: 'electron/build/icons/512x512.png',
  companion: 'companion/build/icon.png',
}

function keyBlack(data, info, frame) {
  const { left, top, width, height } = frame
  const out = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const src = (((top + y) * info.width) + left + x) * info.channels
      const dst = (y * width + x) * 4
      const r = data[src]; const g = data[src + 1]; const b = data[src + 2]; const a = data[src + 3]
      const distance = Math.hypot(r, g, b) / (Math.sqrt(3) * 255)
      const keep = Math.max(0, Math.min(1, (distance - KEY_START) / KEY_BLEND))
      out[dst] = r; out[dst + 1] = g; out[dst + 2] = b; out[dst + 3] = Math.round(a * keep)
    }
  }
  return out
}

/** Bounding box of pixels with alpha above `threshold`. */
export function alphaBox(rgba, width, height, threshold = 8) {
  let minX = width; let minY = height; let maxX = -1; let maxY = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (rgba[(y * width + x) * 4 + 3] > threshold) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) throw new Error('mark is empty')
  return { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

/** Where a box of `w`×`h` sits so its centre is the body's centre. */
export function centred(w, h, body) {
  return { left: Math.round(body.left + (body.size - w) / 2), top: Math.round(body.top + (body.size - h) / 2) }
}

async function loadMark() {
  const { data, info } = await sharp(SOURCE).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width, height } = SOURCE_FRAME
  const keyed = keyBlack(data, info, SOURCE_FRAME)
  const box = alphaBox(keyed, width, height)
  return sharp(keyed, { raw: { width, height, channels: 4 } }).extract(box).png().toBuffer()
}

async function scaledMark(mark, bodySize, { mono = false } = {}) {
  const target = Math.round(bodySize * MARK_FILL)
  let image = sharp(mark).resize(target, target, { fit: 'inside', kernel: sharp.kernel.lanczos3 })
  if (mono) {
    // Tinted: luminance only, brightened so the system tint reads clearly;
    // alpha is kept, so the background stays transparent.
    const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
      const v = Math.min(255, Math.round(80 + lum * 0.9))
      data[i] = v; data[i + 1] = v; data[i + 2] = v
    }
    image = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
  }
  const buffer = await image.png().toBuffer()
  const meta = await sharp(buffer).metadata()
  return { buffer, width: meta.width, height: meta.height }
}

async function iosIcon(mark, background, { mono = false } = {}) {
  const scaled = await scaledMark(mark, ICON_SIZE, { mono })
  const at = centred(scaled.width, scaled.height, { left: 0, top: 0, size: ICON_SIZE })
  const base = background
    ? sharp({ create: { width: ICON_SIZE, height: ICON_SIZE, channels: 3, background } })
    : sharp({ create: { width: ICON_SIZE, height: ICON_SIZE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  const composed = await base.composite([{ input: scaled.buffer, ...at }]).png().toBuffer()
  // App Store icons must be opaque (no alpha channel); the tinted image keeps its alpha.
  if (!background) return sharp(composed).png({ compressionLevel: 9 }).toBuffer()
  return sharp(composed).flatten({ background }).removeAlpha().png({ compressionLevel: 9 }).toBuffer()
}

async function macIcon(mark, fill, size = ICON_SIZE) {
  const k = size / ICON_SIZE
  const body = { left: MAC_BODY.inset * k, top: MAC_BODY.inset * k, size: MAC_BODY.size * k }
  const plate = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <rect x="${body.left}" y="${body.top}" width="${body.size}" height="${body.size}" rx="${MAC_BODY.radius * k}" fill="${fill}"/>
  </svg>`)
  const scaled = await scaledMark(mark, body.size)
  const at = centred(scaled.width, scaled.height, body)
  return sharp(plate).composite([{ input: scaled.buffer, ...at }]).png({ compressionLevel: 9 }).toBuffer()
}

/** iOS 18 appearances; rewritten so `capacitor-assets generate` can't drop them. */
export const IOS_CONTENTS = {
  images: [
    { filename: 'AppIcon-512@2x.png', idiom: 'universal', platform: 'ios', size: '1024x1024' },
    { appearances: [{ appearance: 'luminosity', value: 'dark' }], filename: 'AppIcon-1024-dark.png', idiom: 'universal', platform: 'ios', size: '1024x1024' },
    { appearances: [{ appearance: 'luminosity', value: 'tinted' }], filename: 'AppIcon-1024-tinted.png', idiom: 'universal', platform: 'ios', size: '1024x1024' },
  ],
  info: { author: 'xcode', version: 1 },
}

async function write(relative, buffer) {
  const file = path.join(ROOT, relative)
  await mkdir(path.dirname(file), { recursive: true })
  await sharp(buffer).toFile(file)
}

const STORE_TILES = [
  ['StoreLogo.png', 50, 50],
  ['Square44x44Logo.png', 44, 44],
  ['Square150x150Logo.png', 150, 150],
  ['Wide310x150Logo.png', 310, 150],
]

async function writeStoreTiles(mark) {
  await Promise.all(STORE_TILES.map(async ([file, width, height]) => {
    const scaled = await scaledMark(mark, height)
    const tile = await sharp({ create: { width, height, channels: 3, background: BLACK } })
      .composite([{
        input: scaled.buffer,
        left: Math.round((width - scaled.width) / 2),
        top: Math.round((height - scaled.height) / 2),
      }])
      .png()
      .toBuffer()
    await write(`electron/build/appx/${file}`, tile)
  }))
}

async function main() {
  const mark = await loadMark()
  if (process.argv.includes('--windows-store')) {
    await writeStoreTiles(mark)
    return
  }
  const [light, dark, tinted, macDark, macLight, linux] = await Promise.all([
    iosIcon(mark, WHITE),
    iosIcon(mark, BLACK),
    iosIcon(mark, null, { mono: true }),
    macIcon(mark, BLACK),
    macIcon(mark, WHITE),
    macIcon(mark, BLACK, 512),
  ])
  await Promise.all([
    write(OUTPUTS.iosLight, light),
    write(OUTPUTS.iosDark, dark),
    write(OUTPUTS.iosTinted, tinted),
    write(OUTPUTS.macDark, macDark),
    write(OUTPUTS.macLight, macLight),
    write(OUTPUTS.linux, linux),
    write(OUTPUTS.companion, macDark),
    // Previews for the PR and docs (tinted shown on grey so it is visible).
    write('docs/brand/icons/after-ios-light.png', light),
    write('docs/brand/icons/after-ios-dark.png', dark),
    write('docs/brand/icons/after-ios-tinted.png', await sharp(tinted).flatten({ background: '#6B7280' }).png().toBuffer()),
    write('docs/brand/icons/after-mac-dark.png', macDark),
    write('docs/brand/icons/after-mac-light.png', macLight),
  ])
  await writeFile(path.join(ROOT, IOS_DIR, 'Contents.json'), JSON.stringify(IOS_CONTENTS, null, 2).replace(/\n/g, '\r\n'))
  console.log('app icons written:', Object.values(OUTPUTS).join(', '))
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/').replace(/^\//, '')}` || process.argv[1]?.endsWith('generateAppIcons.mjs')) {
  await main()
}
