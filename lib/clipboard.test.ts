// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from './clipboard'

function fakeDocument(execResult: boolean) {
  const textarea: any = { style: {}, setAttribute: vi.fn(), focus: vi.fn(), select: vi.fn(), setSelectionRange: vi.fn() }
  const doc: any = {
    createElement: vi.fn(() => textarea),
    body: { appendChild: vi.fn(), removeChild: vi.fn() },
    activeElement: null,
    execCommand: vi.fn(() => execResult),
  }
  return { doc, textarea }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('copyText', () => {
  it('TC-CLIP-01: uses the async Clipboard API when it works', async () => {
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const { doc } = fakeDocument(true)
    vi.stubGlobal('document', doc)

    await expect(copyText('sc-abc')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('sc-abc')
    expect(doc.execCommand).not.toHaveBeenCalled()
  })

  it('TC-CLIP-02: falls back to execCommand when writeText rejects (document not focused)', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => { throw new Error('Document is not focused.') }) } })
    const { doc, textarea } = fakeDocument(true)
    vi.stubGlobal('document', doc)

    await expect(copyText('sc-abc')).resolves.toBe(true)
    expect(textarea.value).toBe('sc-abc')
    expect(doc.execCommand).toHaveBeenCalledWith('copy')
    expect(doc.body.removeChild).toHaveBeenCalled()
  })

  it('TC-CLIP-03: reports failure when both paths fail', async () => {
    vi.stubGlobal('navigator', {})
    const { doc } = fakeDocument(false)
    vi.stubGlobal('document', doc)

    await expect(copyText('sc-abc')).resolves.toBe(false)
  })
})
