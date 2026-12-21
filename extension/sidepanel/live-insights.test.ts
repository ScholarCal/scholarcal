import { readFileSync } from 'node:fs'
import vm from 'node:vm'

import { describe, expect, it, vi } from 'vitest'

const source = readFileSync(new URL('./live-insights.js', import.meta.url), 'utf8')

/** Just enough DOM to read back what was rendered. */
function node(tag = 'div'): any {
  const classes = new Set<string>()
  const el: any = {
    tag,
    children: [] as any[],
    textContent: '',
    value: '',
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 0,
    parentElement: null,
    listeners: {} as Record<string, () => void>,
    classList: {
      toggle: (name: string, force?: boolean) => { if (force) classes.add(name); else classes.delete(name) },
      contains: (name: string) => classes.has(name),
    },
    replaceChildren: (...children: any[]) => { el.children = children },
    addEventListener: (type: string, listener: () => void) => { el.listeners[type] = listener },
  }
  return el
}

function load() {
  const context = vm.createContext({ console, Date, Map, Promise, document: { createElement: node }, globalThis: {} as any })
  ;(context as any).globalThis = context
  vm.runInContext(source, context)
  return (context as any).ScholarCalLiveInsights
}

function harness(api: (path: string, method?: string, body?: any) => Promise<any>) {
  const { LiveInsights } = load()
  const groups = ['topics', 'questions', 'actions'].map(() => { const list = node('ul'); list.parentElement = node(); return list })
  const root = {
    section: node(), modeSelect: node('select'), notice: node('p'), transcript: node(),
    topics: groups[0], questions: groups[1], actions: groups[2],
  }
  const timers = { setTimeout: vi.fn(() => 1), clearTimeout: vi.fn() }
  const stored: Record<string, string> = {}
  const storage = { get: async (key: string) => ({ [key]: stored[key] }), set: async (value: Record<string, string>) => { Object.assign(stored, value) } }
  const live = new LiveInsights({ api, root, storage, timers })
  return { live, root, stored }
}

const texts = (list: any) => list.children.map((child: any) => child.textContent)

describe('extension live transcript and insights (MTG-026)', () => {
  it('TC-EXT-LIVE-01: shows the transcript and the insights for it', async () => {
    const api = vi.fn(async (path: string, method?: string, body?: any) => {
      if (path.includes('/transcript')) return { data: [{ segment_index: 0, text: 'Mitochondria make ATP.' }] }
      if (path.endsWith('/insights')) {
        expect(method).toBe('POST')
        expect(body).toEqual({ mode: 'lecture', transcript_text: 'Mitochondria make ATP.' })
        return { insights: { topics: ['Cell energy'], questions: ['How is ATP used?'], action_items: [] } }
      }
      throw new Error(path)
    })
    const { live, root } = harness(api)
    await live.init()
    live.start('m1')
    await live.poll()

    expect(root.section.classList.contains('hidden')).toBe(false)
    expect(texts(root.transcript)).toEqual(['Mitochondria make ATP.'])
    expect(texts(root.topics)).toEqual(['Cell energy'])
    expect(texts(root.questions)).toEqual(['How is ATP used?'])
    expect(root.actions.parentElement.classList.contains('hidden')).toBe(true)
    expect(api).toHaveBeenCalledWith('/api/meetings/m1/transcript?after_index=-1')
  })

  it('TC-EXT-LIVE-02: reads only new segments and remembers the chosen mode', async () => {
    let call = 0
    const api = vi.fn(async (path: string, _method?: string, body?: any) => {
      if (path.includes('/transcript')) {
        call += 1
        return { data: call === 1 ? [{ segment_index: 0, text: 'Welcome.' }] : [{ segment_index: 1, text: 'Agenda.' }] }
      }
      return { insights: { topics: [body.mode], questions: [], action_items: [] } }
    })
    const { live, root, stored } = harness(api)
    await live.init()
    await live.setMode('business')
    expect(stored.scholarcal_insight_mode).toBe('business')
    live.start('m1')
    await live.poll()
    await live.poll()

    expect(api).toHaveBeenCalledWith('/api/meetings/m1/transcript?after_index=0')
    expect(texts(root.transcript)).toEqual(['Welcome.', 'Agenda.'])
    expect(texts(root.topics)).toEqual(['business'])
  })

  it('TC-EXT-LIVE-03: a failed read keeps the recording message calm and retries', async () => {
    const api = vi.fn(async () => { throw new Error('offline') })
    const { live, root } = harness(api)
    await live.init()
    live.start('m1')
    await live.poll()
    expect(root.notice.textContent).toContain('still being saved')
  })

  it('TC-EXT-LIVE-04: merges by segment index and replaces a revised segment', () => {
    const { mergeSegments } = load()
    const first = mergeSegments([], [{ segment_index: 1, text: 'b' }, { segment_index: 0, text: 'a' }])
    expect(first.map((s: any) => s.text)).toEqual(['a', 'b'])
    expect(mergeSegments(first, [{ segment_index: 1, text: 'b' }])).toBe(first)
    expect(mergeSegments(first, [{ segment_index: 1, text: 'B' }]).map((s: any) => s.text)).toEqual(['a', 'B'])
  })

  it('TC-EXT-LIVE-05: Stop reads the whole transcript, so a retried earlier segment appears', async () => {
    const reads: string[] = []
    let stopped = false
    const api = vi.fn(async (path: string) => {
      if (path.includes('/transcript')) {
        reads.push(path)
        return stopped
          ? { data: [{ segment_index: 0, text: 'Recovered.' }, { segment_index: 1, text: 'Later.' }] }
          : { data: [{ segment_index: 1, text: 'Later.' }] }
      }
      return { insights: null }
    })
    const { live, root } = harness(api)
    await live.init()
    live.start('m1')
    await live.poll()
    expect(texts(root.transcript)).toEqual(['Later.'])

    stopped = true
    await live.finish()
    expect(reads[reads.length - 1]).toBe('/api/meetings/m1/transcript?after_index=-1')
    expect(texts(root.transcript)).toEqual(['Recovered.', 'Later.'])
  })

  it('TC-EXT-LIVE-06: a recording that failed to start stops polling', async () => {
    const api = vi.fn(async () => ({ data: [] }))
    const { live, root } = harness(api)
    await live.init()
    live.start('m1')
    live.cancel()
    expect(live.meetingId).toBeNull()
    expect(live.timer).toBeNull()
    expect(root.section.classList.contains('hidden')).toBe(true)
    await live.poll()
    expect(api).not.toHaveBeenCalled()
  })
})
