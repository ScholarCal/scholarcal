import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(
  resolve(process.cwd(), 'public/vendor/scroll-world/scrub-engine.js'),
  'utf8',
)

describe('scroll-world vendor teardown', () => {
  it('registers and removes the same single scroll listener', () => {
    expect(source.match(/addEventListener\('scroll'/g)).toHaveLength(1)
    expect(source).toContain("addEventListener('scroll', onScrollListener")
    expect(source).toContain("removeEventListener('scroll', onScrollListener)")
    expect(source).not.toContain("addEventListener('scroll', () =>")
  })

  it('cancels a queued scroll read and removes unconsumed gesture listeners', () => {
    expect(source).toContain('cancelAnimationFrame(readRafId)')
    expect(source).toContain("removeEventListener('pointerdown', onFirstGesture)")
    expect(source).toContain("removeEventListener('touchstart', onFirstGesture)")
  })
})
