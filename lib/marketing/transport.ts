import type { Completion } from './agent'
import { cited, type Source } from './product'

// A whole cited sentence is the smallest safe unit. A provider frame can split
// both the citation and a credential. Never forward unvalidated frame bytes.
export async function streamAnswer(
  response: Response,
  sources: Source[],
  emit: (s: string) => void,
): Promise<Completion> {
  if (!response.body) throw Error('Missing response stream')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = '',
    text = '',
    pending = '',
    done = false,
    blocked = false
  let usage: Completion['usage']
  try {
    while (!done) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += chunk.value
      const lines = buffer.split('\n')
      buffer = lines.pop()!
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const frame = line.slice(5).trim()
        if (frame === '[DONE]') {
          done = true
          break
        }
        const event = JSON.parse(frame)
        if (event.error) throw Error('Agent stream failed')
        if (event.usage) usage = event.usage
        const token = event.choices?.[0]?.delta?.content
        if (!token) continue
        text += token
        pending += token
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
  return { choices: [{ message: { content: blocked ? 'ESCALATE' : text } }], usage }
}
