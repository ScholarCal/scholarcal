import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { alphaBox, centred, IOS_CONTENTS, MAC_BODY, OUTPUTS } from '../../scripts/generateAppIcons.mjs'

const root = join(__dirname, '../..')
const file = (relative: string) => join(root, relative)

async function raw(relative: string) {
  const { data, info } = await sharp(file(relative)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, info }
}

/** Bounding box of pixels that differ from the given background colour. */
function contentBox(data: Buffer, width: number, height: number, bg: [number, number, number], tolerance = 24) {
  let minX = width; let minY = height; let maxX = -1; let maxY = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const differs = data[i + 3] > 8 && (Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2])) > tolerance
      if (differs) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  return { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

describe('BRD-ICON-001 app icons', () => {
  it('TC-BRD-ICON-01: centring and bounding-box helpers are exact', () => {
    expect(centred(100, 50, { left: 0, top: 0, size: 1024 })).toEqual({ left: 462, top: 487 })
    const rgba = Buffer.alloc(10 * 10 * 4)
    rgba[(3 * 10 + 2) * 4 + 3] = 255
    rgba[(7 * 10 + 6) * 4 + 3] = 255
    expect(alphaBox(rgba, 10, 10)).toEqual({ left: 2, top: 3, width: 5, height: 5 })
  })

  it('TC-BRD-ICON-02: iOS has Any (white), Dark (black) and Tinted (transparent) appearances', async () => {
    const contents = JSON.parse(readFileSync(file('ios/App/App/Assets.xcassets/AppIcon.appiconset/Contents.json'), 'utf8'))
    expect(contents).toEqual(IOS_CONTENTS)
    const light = await raw(OUTPUTS.iosLight)
    const dark = await raw(OUTPUTS.iosDark)
    const tinted = await raw(OUTPUTS.iosTinted)
    for (const icon of [light, dark, tinted]) expect([icon.info.width, icon.info.height]).toEqual([1024, 1024])
    expect([...light.data.subarray(0, 4)]).toEqual([255, 255, 255, 255])
    expect([...dark.data.subarray(0, 4)]).toEqual([0, 0, 0, 255])
    expect(tinted.data[3]).toBe(0)
    expect((await sharp(file(OUTPUTS.iosLight)).metadata()).hasAlpha).toBe(false)
    expect((await sharp(file(OUTPUTS.iosDark)).metadata()).hasAlpha).toBe(false)
  })

  it('TC-BRD-ICON-03: the mark is large (>= 80% of the icon on its long side) and centred within 2 px', async () => {
    for (const [relative, bg] of [[OUTPUTS.iosLight, [255, 255, 255]], [OUTPUTS.iosDark, [0, 0, 0]]] as const) {
      const { data, info } = await raw(relative)
      const box = contentBox(data, info.width, info.height, bg as [number, number, number])
      expect(Math.max(box.width, box.height) / 1024, relative).toBeGreaterThanOrEqual(0.8)
      expect(Math.abs(box.left + box.width / 2 - 512), relative).toBeLessThanOrEqual(2)
      expect(Math.abs(box.top + box.height / 2 - 512), relative).toBeLessThanOrEqual(2)
    }
  })

  it('TC-BRD-ICON-04: the tinted icon is monochrome', async () => {
    const { data } = await raw(OUTPUTS.iosTinted)
    let coloured = 0
    let visible = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue
      visible += 1
      if (data[i] !== data[i + 1] || data[i + 1] !== data[i + 2]) coloured += 1
    }
    expect(visible).toBeGreaterThan(100_000)
    expect(coloured).toBe(0)
  })

  it('TC-BRD-ICON-05: macOS icons use Apple\'s 824 px body on a transparent 1024 canvas, black by default', async () => {
    for (const relative of [OUTPUTS.macDark, OUTPUTS.companion, OUTPUTS.macLight]) {
      const { data, info } = await raw(relative)
      expect([info.width, info.height]).toEqual([1024, 1024])
      expect(data[3]).toBe(0) // corner outside the body is transparent
      const centre = (512 * 1024 + 512) * 4
      expect(data[centre + 3]).toBe(255)
      const edge = ((MAC_BODY.inset + 300) * 1024 + MAC_BODY.inset + 2) * 4 // inside the body, left edge
      const expected = relative === OUTPUTS.macLight ? 255 : 0
      expect(data[edge]).toBe(expected)
    }
    expect(readFileSync(file(OUTPUTS.companion)).equals(readFileSync(file(OUTPUTS.macDark)))).toBe(true)
    expect((await sharp(file(OUTPUTS.linux)).metadata()).width).toBe(512)
  })

  it('TC-BRD-ICON-06: regenerating assets cannot silently drop the variants', () => {
    const pkg = JSON.parse(readFileSync(file('package.json'), 'utf8'))
    expect(pkg.scripts['mobile:assets']).toMatch(/node scripts\/generateAppIcons\.mjs$/)
    expect(pkg.scripts['icons:app']).toBe('node scripts/generateAppIcons.mjs')
    expect(readFileSync(file('scripts/generate-brand-assets.mjs'), 'utf8')).not.toContain("'electron/build/icon.png'")
  })
})
