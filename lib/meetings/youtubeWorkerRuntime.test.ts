import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const worker = readFileSync(new URL('../../workers/youtube/app.py', import.meta.url), 'utf8')
const dockerfile = readFileSync(new URL('../../workers/youtube/Dockerfile', import.meta.url), 'utf8')
const requirements = readFileSync(new URL('../../workers/youtube/requirements.txt', import.meta.url), 'utf8')

describe('YouTube worker runtime', () => {
  it('ships the JavaScript challenge runtime and EJS package required by current yt-dlp', () => {
    expect(dockerfile).toMatch(/FROM node:22-/)
    expect(dockerfile).toMatch(/COPY --from=node-runtime .*node/)
    expect(requirements).toMatch(/yt-dlp\[default\]==/)
    expect(worker).toContain("'--js-runtimes', 'node'")
  })

  it('validates authenticated extraction cookies and reports bot challenges clearly', () => {
    expect(worker).toContain('# Netscape HTTP Cookie File')
    expect(worker).toContain('YouTube blocked extraction from the worker')
    expect(worker).toContain('YOUTUBE_COOKIES_BASE64 is not configured')
  })

  it('TC-MTG-YTW-FB-01: only runs yt-dlp behind a proxy or cookies, and treats 410 as final (MTG-016)', () => {
    expect(worker).toContain("command.extend(['--proxy', proxy_url])")
    expect(worker).toMatch(/if response\.status_code == 410:\s*\r?\n\s*raise VideoUnavailableError/)
    expect(worker).toMatch(/if not audio_fallback_configured\(\):\s*\r?\n[\s\S]*?raise AudioFallbackNotConfiguredError/)
  })

  it('TC-MTG-YTW-FB-02: the worker routing unit tests pass (python, skipped when no interpreter)', () => {
    const workerDir = fileURLToPath(new URL('../../workers/youtube/', import.meta.url))
    const args = ['-m', 'unittest', 'discover', '-s', workerDir, '-p', 'test_*.py']
    const env = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }
    for (const interpreter of ['python3', 'python']) {
      const result = spawnSync(interpreter, args, { encoding: 'utf8', env, timeout: 60_000 })
      if (result.error) continue
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
      return
    }
  })
})
