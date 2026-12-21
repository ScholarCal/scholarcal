import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Guards the seam between app/globals.css and tailwind.config.js.
 *
 * A semantic token defined in CSS but not mapped in the Tailwind theme fails
 * silently: `bg-input` is simply never emitted, so the element paints nothing
 * and looks absent rather than broken. That is exactly how every unchecked
 * Switch became invisible in dark mode, a transparent track behind a thumb the
 * same colour as the surface, with nobody able to tell the control was there at
 * all. Focus rings, cards and destructive buttons were missing for the same
 * reason and nothing failed.
 *
 * These assertions are cheap; the bug class they prevent is not.
 */

const ROOT = path.resolve(__dirname, '../..')
const css = fs.readFileSync(path.join(ROOT, 'app/globals.css'), 'utf8')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const tailwind = require(path.join(ROOT, 'tailwind.config.js'))

/** Tokens that must be reachable as Tailwind colour utilities. */
const REQUIRED_TOKENS = [
  'background', 'foreground',
  'card', 'popover',
  'primary', 'secondary', 'muted', 'accent', 'destructive',
  'border', 'input', 'ring',
] as const

function rootBlock(): string {
  const start = css.indexOf(':root {')
  const end = css.indexOf('}', start)
  return css.slice(start, end)
}

function darkBlock(): string {
  const start = css.indexOf('.dark {')
  const end = css.indexOf('}', start)
  return css.slice(start, end)
}

function flattenColorKeys(colors: Record<string, unknown>): Set<string> {
  return new Set(Object.keys(colors ?? {}))
}

describe('tailwind theme covers the CSS design tokens', () => {
  const colors = (tailwind?.theme?.extend?.colors ?? {}) as Record<string, unknown>
  const mapped = flattenColorKeys(colors)

  it.each(REQUIRED_TOKENS)('TC-THEME-01: %s is mapped in tailwind.config.js', (token) => {
    expect(mapped.has(token)).toBe(true)
  })

  it('TC-THEME-02: every mapped colour references a variable that exists in :root', () => {
    const root = rootBlock()
    const serialized = JSON.stringify(colors)
    const referenced = [...serialized.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1])
    expect(referenced.length).toBeGreaterThan(0)
    for (const variable of new Set(referenced)) {
      expect(root, `${variable} is referenced by tailwind but never defined in :root`)
        .toContain(`${variable}:`)
    }
  })

  it('TC-THEME-03: dark mode redefines every colour token, so nothing inherits a light value', () => {
    // A token defined only in :root keeps its light value under .dark, which is
    // how a control ends up invisible against a dark surface.
    const dark = darkBlock()
    for (const token of REQUIRED_TOKENS) {
      expect(dark, `--${token} is not redefined under .dark`).toContain(`--${token}:`)
    }
  })

  it('TC-THEME-04: input and background are distinct, so an unchecked control is visible', () => {
    // The specific regression: an unchecked Switch paints bg-input and its thumb
    // paints bg-background. Equal values make the control disappear.
    for (const [label, block] of [['light', rootBlock()], ['dark', darkBlock()]] as const) {
      const read = (name: string) =>
        block.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1]?.trim()
      expect(read('input'), `${label}: --input is undefined`).toBeTruthy()
      expect(read('input'), `${label}: --input equals --background, control is invisible`)
        .not.toBe(read('background'))
      expect(read('input'), `${label}: --input equals --card, control is invisible on a card`)
        .not.toBe(read('card'))
    }
  })
})
