import { cited, type Source } from './product'

// A whole cited sentence is the smallest safe unit. A provider frame can split
// both the citation and a credential. Never forward unvalidated frame bytes.
export async function streamAnswer(response: Response, sources: Source[], emit: (s: string) => void) {
  if (!response.body) throw Error('Missing response stream')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = '',
    text = '',
    pending = '',
    done = false,
    blocked = false
  const usage: Record<string, number> = {}
  try {
    while (!done) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += chunk.value
      const lines = buffer.split('\n')
      buffer = lines.pop()!
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const event = JSON.parse(line.slice(5))
        if (event.type === 'error') throw Error('Agent stream failed')
        if (event.type === 'message_start') Object.assign(usage, event.message.usage)
        if (event.type === 'message_delta') Object.assign(usage, event.usage)
        if (event.type === 'message_stop') {
          done = true
          break
        }
        if (event.type !== 'content_block_delta' || event.delta.type !== 'text_delta') continue
        text += event.delta.text
        pending += event.delta.text
        if (!blocked && /\[M[\dM, ]+\][.!?]\s*$/.test(pending)) {
          const answer = cited(pending, sources)
          if (!answer || /ESCALATE/i.test(text)) blocked = true
          else emit(answer.text + ' ')
          pending = ''
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
  if (!done) throw Error('Incomplete response')
  return { content: [{ type: 'text', text: blocked ? 'ESCALATE' : text }], usage }
}
