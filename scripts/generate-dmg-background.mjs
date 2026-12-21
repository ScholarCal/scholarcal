#!/usr/bin/env node
// DSK-008. Renders the macOS installer (DMG) window background:
//   electron/build/background.png     660x460 (1x, sets the window size)
//   electron/build/background@2x.png  1320x920 (Retina; electron-builder merges
//                                       both into one HiDPI TIFF with tiffutil)
//
// The layout must match `build.dmg.contents` in electron/package.json: the app
// icon is centred at (230, 250) and the Applications link at (430, 250), inside
// the shaded panel. Change both together.
//
// Text is drawn with the system's Inter (the web app's UI font). Run:
//   node scripts/generate-dmg-background.mjs
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = path.join(ROOT, 'electron/build')

export const DMG_LAYOUT = {
  width: 660,
  height: 460,
  columns: [110, 550],
  rows: [140, 360],
  app: { x: 230, y: 250 },
  applications: { x: 430, y: 250 },
}

// docs/brand/README.md palette, light-surface variant.
const COLORS = {
  canvas: '#FFFFFF',
  panel: '#F3F5FA',
  rule: '#DCE1EB',
  midnight: '#070B14',
  muted: '#5B6478',
  blue: '#4F8CFF',
  violet: '#8B5CF6',
}

function backgroundSvg(scale) {
  const { width, height, columns, rows } = DMG_LAYOUT
  const [left, right] = columns
  const [top, bottom] = rows
  const font = `'Inter Display', Inter, 'Avenir Next', 'Helvetica Neue', sans-serif`
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="agent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="${COLORS.blue}"/>
      <stop offset="1" stop-color="${COLORS.violet}"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="${COLORS.canvas}"/>
  <rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" fill="${COLORS.panel}"/>
  <g stroke="${COLORS.rule}" stroke-width="1" shape-rendering="crispEdges">
    <line x1="${left + 0.5}" y1="0" x2="${left + 0.5}" y2="${height}"/>
    <line x1="${right - 0.5}" y1="0" x2="${right - 0.5}" y2="${height}"/>
    <line x1="0" y1="${top + 0.5}" x2="${width}" y2="${top + 0.5}"/>
    <line x1="0" y1="${bottom - 0.5}" x2="${width}" y2="${bottom - 0.5}"/>
  </g>
  <g font-family="${font}" font-size="30" font-weight="500" letter-spacing="-0.6" text-anchor="middle">
    <text x="${width / 2}" y="64"><tspan fill="${COLORS.midnight}" font-weight="600">ScholarCal</tspan><tspan fill="${COLORS.muted}">, the calendar</tspan></text>
    <text x="${width / 2}" y="102"><tspan fill="${COLORS.muted}">built for</tspan><tspan dx="8" fill="url(#agent)" font-weight="600">AI agents</tspan></text>
  </g>
</svg>`)
}

async function main() {
  for (const [scale, name] of [[1, 'background.png'], [2, 'background@2x.png']]) {
    const out = path.join(OUT_DIR, name)
    await sharp(backgroundSvg(scale), { density: 72 * scale })
      .resize(DMG_LAYOUT.width * scale, DMG_LAYOUT.height * scale)
      .flatten({ background: COLORS.canvas })
      .png({ compressionLevel: 9 })
      .toFile(out)
    console.log(`wrote ${path.relative(ROOT, out)}`)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main()
}
