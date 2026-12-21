import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { DMG_LAYOUT } from '../../scripts/generate-dmg-background.mjs'

/**
 * DSK-008. The macOS installer window is a background image plus icon positions
 * in electron-builder's `dmg` config. Finder places icons by point coordinates,
 * so if the artwork and the config drift apart the app icon lands outside the
 * shaded panel or on top of the headline. These assertions keep them in step.
 */

const root = process.cwd()
const electronPackage = JSON.parse(readFileSync(resolve(root, 'electron/package.json'), 'utf8'))
const dmg = electronPackage.build.dmg

describe('macOS DMG installer window', () => {
  it('uses the branded background with a Retina variant at exactly 2x', async () => {
    expect(dmg.background).toBe('build/background.png')
    const one = await sharp(resolve(root, 'electron', dmg.background)).metadata()
    const two = await sharp(resolve(root, 'electron/build/background@2x.png')).metadata()
    expect([one.width, one.height]).toEqual([DMG_LAYOUT.width, DMG_LAYOUT.height])
    expect([two.width, two.height]).toEqual([DMG_LAYOUT.width * 2, DMG_LAYOUT.height * 2])
  })

  it('sizes the window to the artwork', () => {
    expect(dmg.window).toEqual({ width: DMG_LAYOUT.width, height: DMG_LAYOUT.height })
  })

  it('places the app and the Applications link where the artwork expects them', () => {
    const app = dmg.contents.find((c: { type: string }) => c.type === 'file')
    const link = dmg.contents.find((c: { type: string }) => c.type === 'link')
    expect(app).toMatchObject(DMG_LAYOUT.app)
    expect(link).toMatchObject({ ...DMG_LAYOUT.applications, path: '/Applications' })
  })

  it('keeps both icons and their labels inside the shaded panel', () => {
    const [left, right] = DMG_LAYOUT.columns
    const [top, bottom] = DMG_LAYOUT.rows
    const half = dmg.iconSize / 2
    const labelBottom = 24 + dmg.iconTextSize
    for (const { x, y } of dmg.contents) {
      expect(x - half).toBeGreaterThan(left)
      expect(x + half).toBeLessThan(right)
      expect(y - half).toBeGreaterThan(top)
      expect(y + half + labelBottom).toBeLessThan(bottom)
    }
  })

  it('ships the app icon the DMG shows', () => {
    expect(existsSync(resolve(root, 'electron', electronPackage.build.mac.icon))).toBe(true)
  })
})
