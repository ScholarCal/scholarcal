import { afterEach, expect, it, vi } from 'vitest'
import { startLiveTranscript } from './liveTranscript'

afterEach(() => vi.unstubAllGlobals())

it('sends PCM in Scribe frames and replaces interim words when a phrase commits', async () => {
  class Socket {
    static opened: Socket
    send = vi.fn()
    close = vi.fn()
    onopen!: () => void
    onmessage!: (event: { data: string }) => void
    constructor(readonly url: string) { Socket.opened = this }
  }
  vi.stubGlobal('WebSocket', Socket)
  const onState = vi.fn()
  const live = await startLiveTranscript({ requestToken: async () => 'test', onState })
  const ws = Socket.opened
  expect(new URL(ws.url).searchParams.get('commit_strategy')).toBe('vad')
  live!.send(new Int16Array([1, 2]))
  expect(ws.send).not.toHaveBeenCalled()
  ws.onopen()
  expect(JSON.parse(ws.send.mock.calls[0][0])).toEqual({
    message_type: 'input_audio_chunk', audio_base_64: 'AQACAA==', sample_rate: 16000, commit: false,
  })
  ws.onmessage({ data: '{"message_type":"partial_transcript","text":"Good mor"}' })
  expect(onState).toHaveBeenLastCalledWith({ committed: [], partial: 'Good mor' })
  ws.onmessage({ data: '{"message_type":"committed_transcript","text":"Good morning."}' })
  expect(onState).toHaveBeenLastCalledWith({ committed: ['Good morning.'], partial: '' })
  live!.close()
  live!.send(new Int16Array([1]))
  expect(ws.send).toHaveBeenCalledTimes(1)
})
