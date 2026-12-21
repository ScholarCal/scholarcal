/**
 * Parse a model's JSON reply tolerantly.
 *
 * gpt-5.x cannot be forced into json_object mode, so replies sometimes arrive
 * wrapped in ```json fences or with a sentence before/after the object. Strip
 * fences, then fall back to the outermost {...} span. Returns null when no
 * object can be recovered, so callers keep their explicit fallback path.
 */
export function parseModelJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null
  const attempts: string[] = []
  const trimmed = raw.trim()
  attempts.push(trimmed)
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) attempts.push(fenced[1].trim())
  const first = trimmed.indexOf('{')
  const last = trimmed.lastIndexOf('}')
  if (first !== -1 && last > first) attempts.push(trimmed.slice(first, last + 1))
  for (const candidate of attempts) {
    try {
      const parsed = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch {
      // try the next candidate
    }
  }
  return null
}
