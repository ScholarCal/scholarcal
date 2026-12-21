import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// BRD-LIGHT-001: the marketing WebGL scenes painted navy in every theme, so in
// light mode the top of each marketing page was a dark band with near-black
// headings on it. The canvases now clear transparent and the navy is a
// dark-mode-only CSS layer.
const source = (file: string) => readFileSync(join(__dirname, file), 'utf8')
const clearAlphas = (code: string) =>
  [...code.matchAll(/setClearColor\(\s*[^,]+,\s*([\d.]+)\s*\)/g)].map(m => Number(m[1]))

describe('marketing backgrounds in light mode (BRD-LIGHT-001)', () => {
  it('TC-BRD-LIGHT-01: the neural mesh clears transparent and paints navy only in dark mode', () => {
    const code = source('ParticleCircuitBackground.tsx')
    expect(clearAlphas(code)).toEqual([0])
    expect(code).toMatch(/className="[^"]*\bdark:bg-\[#070b14\][^"]*"/)
    // Its black-fading lines are toned down on the light canvas.
    expect(code).toMatch(/className="[^"]*\bopacity-40\b[^"]*\bdark:opacity-100\b[^"]*"/)
  })

  it('TC-BRD-LIGHT-02: the hero orb has no navy veil in light mode', () => {
    const code = source('AiOrbBackground.tsx')
    expect(clearAlphas(code)).toEqual([0])
    expect(code).toMatch(/className="[^"]*\bdark:bg-\[#000010\]\/20\b[^"]*"/)
  })
})
