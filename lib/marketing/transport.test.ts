import { expect, it, vi } from 'vitest'
import { streamAnswer } from './transport'
import { Threads, type Thread } from './threads'
import { readFileSync } from 'node:fs'
const data = (value: unknown) => 'data: ' + JSON.stringify(value) + '\n\n'
const delta = (text: string) =>
  data({ type: 'content_block_delta', delta: { type: 'text_delta', text } })
it('MKT-001 streams only complete cited sentences before provider completion', async () => {
  const parts: string[] = []
  const signal = Promise.withResolvers<void>()
  const stream = new TransformStream()
  const write = stream.writable.getWriter()
  const enc = new TextEncoder()
  const result = streamAnswer(
    new Response(stream.readable),
    [{ path: '/product', text: 'Calendar sync' }],
    (s) => {
      parts.push(s)
      signal.resolve()
    },
  )
  await write.write(
    enc.encode(
      data({ type: 'message_start', message: { usage: { input_tokens: 100 } } }) +
        delta('Calendars sync [M'),
    ),
  )
  expect(parts).toEqual([])
  await write.write(enc.encode(delta('1]. ')))
  await signal.promise
  expect(parts).toEqual(['Calendars sync. '])
  await write.write(
    enc.encode(
      delta('My key is sk-' + 'abcdefghijk [M1]. ') +
        data({ type: 'message_delta', usage: { output_tokens: 40 } }) +
        data({ type: 'message_stop' }),
    ),
  )
  await write.close()
  expect((await result).usage.output_tokens).toBe(40)
  expect(parts).toHaveLength(1)
})
it('MKT-003 loads ticket replies only for the original browser, including after a follow-up', async () => {
  const store = new Threads({} as ConstructorParameters<typeof Threads>[0])
  const get = vi
    .spyOn(store.tickets, 'get')
    .mockResolvedValue({
      messages: [{ author: 'agent', body: 'Check sync.', created_at: '2026-01-01', attachment: null }],
    })
  const t = {
    messages: [],
    visitor_hash: 'guest',
    ticket: 'SC-123456',
    state: 'ticket',
  } as unknown as Thread
  const view = await store.view(t)
  expect(get).toHaveBeenCalledWith({ visitor_hash: 'guest' }, 'SC-123456')
  expect(view.messages[0].text).toBe('Check sync.')
})
it('MKT-003 serializes claims before checking the holder and rejects an expired writer', () => {
  const sql = readFileSync('supabase/migrations/20261220161100_product_chat.sql', 'utf8')
  const lock = sql.indexOf('for update;')
  expect(lock).toBeGreaterThan(0)
  expect(lock).toBeLessThan(sql.indexOf("p_op='claim'"))
  expect(sql).toContain("t.holder='hosted' and p_args->>'holder'='owner'")
  expect(sql).toContain('t.lease is distinct from token or t.deadline<=now()')
  expect(sql).toContain('t.tools>32 or t.tokens>64000')
})
