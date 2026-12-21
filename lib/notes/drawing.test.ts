import { describe, expect, it } from 'vitest'

import {
  DrawingValidationError,
  MAX_SCENE_ELEMENTS,
  isEmptyScene,
  pdfPagesToElements,
  sanitizeScene,
} from './drawing'

describe('sanitizeScene', () => {
  it('TC-DRW-01: refuses a shape the editor would crash on', () => {
    // A stored crash cannot be recovered through the UI that stored it.
    expect(() => sanitizeScene(null)).toThrow(DrawingValidationError)
    expect(() => sanitizeScene('a drawing')).toThrow(DrawingValidationError)
    expect(() => sanitizeScene({ appState: {} })).toThrow(/elements array/i)
    expect(() => sanitizeScene({ elements: 'nope' })).toThrow(/elements array/i)
  })

  it('TC-DRW-02: accepts a scene it does not understand', () => {
    // Excalidraw changes its element shape between versions; its own churn must
    // not become a save failure.
    const scene = sanitizeScene({
      elements: [{ type: 'somethingNew', mystery: { nested: true } }],
      appState: {},
    })
    expect(scene.elements).toHaveLength(1)
    expect((scene.elements[0] as Record<string, unknown>).mystery).toEqual({ nested: true })
  })

  it('TC-DRW-03: strips inlined image bytes but keeps the reference', () => {
    // Excalidraw inlines images as base64 dataURLs, which is how a scene
    // silently becomes tens of megabytes. The bytes belong in blob storage.
    const scene = sanitizeScene({
      elements: [{ type: 'image', fileId: 'abc' }],
      appState: {},
      files: {
        abc: { id: 'abc', mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA' },
      },
    })

    expect(scene.files?.abc).toEqual({ id: 'abc', mimeType: 'image/png' })
    expect((scene.elements[0] as Record<string, unknown>).fileId).toBe('abc')
  })

  it('TC-DRW-04: keeps a blob-hosted image URL, which is not inlined bytes', () => {
    const scene = sanitizeScene({
      elements: [],
      appState: {},
      files: { p1: { id: 'p1', mimeType: 'image/png', dataURL: 'https://blob.example/p1.png' } },
    })
    expect((scene.files?.p1 as Record<string, unknown>).dataURL).toBe('https://blob.example/p1.png')
  })

  it('TC-DRW-05: does not reopen a note into someone else’s half-finished gesture', () => {
    // Excalidraw keeps selection, drag and cursor state in appState. Persisting
    // it means reopening mid-interaction.
    const scene = sanitizeScene({
      elements: [],
      appState: {
        viewBackgroundColor: '#ffffff',
        zoom: { value: 1.5 },
        selectedElementIds: { abc: true },
        draggingElement: { type: 'rectangle' },
        cursorButton: 'down',
      },
    })

    expect(scene.appState).toEqual({ viewBackgroundColor: '#ffffff', zoom: { value: 1.5 } })
  })

  it('TC-DRW-06: refuses a scene too large to be a drawing', () => {
    const huge = {
      elements: [{ type: 'text', text: 'x'.repeat(5 * 1024 * 1024) }],
      appState: {},
    }
    expect(() => sanitizeScene(huge)).toThrow(/limit/i)
  })

  it('TC-DRW-07: refuses more elements than a drawing plausibly has', () => {
    const many = {
      elements: Array.from({ length: MAX_SCENE_ELEMENTS + 1 }, () => ({ type: 'line' })),
      appState: {},
    }
    expect(() => sanitizeScene(many)).toThrow(/at most/i)
  })
})

describe('isEmptyScene', () => {
  it('TC-DRW-08: an untouched canvas holds nothing', () => {
    expect(isEmptyScene({ elements: [], appState: {} })).toBe(true)
    expect(isEmptyScene({ elements: [{ type: 'line' }], appState: {} })).toBe(false)
  })
})

describe('pdfPagesToElements', () => {
  const pages = [
    { url: 'https://blob.example/p1.png', width: 800, height: 1000 },
    { url: 'https://blob.example/p2.png', width: 800, height: 1000 },
  ]

  it('TC-DRW-09: locks the pages, so annotations cannot be dragged off them', () => {
    // A worksheet that can be pulled out from under its own annotations is
    // worse than one that cannot be moved at all.
    const { elements } = pdfPagesToElements(pages)
    expect(elements).toHaveLength(2)
    expect(elements.every((element) => element.locked === true)).toBe(true)
    expect(elements.every((element) => element.type === 'image')).toBe(true)
  })

  it('TC-DRW-10: stacks pages down the canvas without overlapping them', () => {
    const { elements } = pdfPagesToElements(pages)
    const [first, second] = elements
    expect(first.y).toBe(0)
    expect(Number(second.y)).toBeGreaterThan(Number(first.y) + Number(first.height))
  })

  it('TC-DRW-11: references each page by blob URL rather than inlining it', () => {
    const { elements, files } = pdfPagesToElements(pages)
    const fileId = String(elements[0].fileId)
    expect((files[fileId] as Record<string, unknown>).dataURL).toBe('https://blob.example/p1.png')

    // And the result survives the sanitizer that runs before storage.
    const scene = sanitizeScene({ elements, appState: {}, files })
    expect(scene.elements).toHaveLength(2)
    expect(Object.keys(scene.files ?? {})).toHaveLength(2)
  })
})
