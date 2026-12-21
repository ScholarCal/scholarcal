import katex from 'katex'

import { extractMath, restoreMath, type MathSpan } from '@/lib/markdown/mathSpans'

/**
 * Matches the options the notes editor renders with, so a formula looks the
 * same wherever it appears. `trust: false` is the load-bearing one: these
 * strings come from a model reading a transcript, and \\href or \\url in one
 * would otherwise become a live link in the page.
 */
const SAFE_KATEX_OPTIONS = {
  throwOnError: false,
  strict: 'warn' as const,
  trust: false,
  maxExpand: 500,
  maxSize: 8,
  output: 'htmlAndMathml' as const,
}

function renderMath(span: MathSpan): string {
  try {
    return katex.renderToString(span.latex, { ...SAFE_KATEX_OPTIONS, displayMode: span.display })
  } catch {
    // A formula that will not parse is still worth showing as its source,
    // which is what happened to all of them before this existed.
    return span.display ? `<pre class="sc-code-block"><code>${span.latex}</code></pre>` : `<code>${span.latex}</code>`
  }
}

/**
 * Lightweight markdown-to-HTML converter for AI responses.
 * Handles the subset needed for ScholarCal answers: code blocks, inline code,
 * bold, italic, lists, and line breaks.
 *
 * Maths is rendered with KaTeX. It used to pass through as-is, so a live-insight
 * answer containing a fraction showed the reader `\\frac{y_2-y_1}{x_2-x_1}`
 * instead of the fraction. Formulas are lifted out before anything else runs:
 * their braces and backslashes would otherwise be chewed through by the bold,
 * italic and list rules, and HTML-escaping the inside of a formula corrupts it.
 */
export function simpleMarkdownToHtml(text: string): string {
  const { text: withPlaceholders, spans } = extractMath(text)

  // Escape HTML entities
  let html = withPlaceholders
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

  // Fenced code blocks: ```lang\n...\n```
  html = html.replace(/```(\w*)\n([\s\S]*?)```/g, (_m, _lang, code) => {
    return `<pre class="sc-code-block"><code>${code.trimEnd()}</code></pre>`
  })

  // Inline code: `...`
  html = html.replace(/`([^`\n]+)`/g, '<code class="sc-inline-code">$1</code>')

  // Bold: **...**
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')

  // Italic: *...*
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>')

  // Process line-by-line for lists and paragraphs
  const lines = html.split('\n')
  const result: string[] = []
  let inUl = false
  let inOl = false

  for (const line of lines) {
    const ulMatch = line.match(/^\s*[-*]\s+(.+)/)
    const olMatch = line.match(/^\s*\d+\.\s+(.+)/)

    if (ulMatch) {
      if (!inUl) { result.push('<ul class="sc-list">'); inUl = true }
      if (inOl) { result.push('</ol>'); inOl = false }
      result.push(`<li>${ulMatch[1]}</li>`)
    } else if (olMatch) {
      if (!inOl) { result.push('<ol class="sc-list">'); inOl = true }
      if (inUl) { result.push('</ul>'); inUl = false }
      result.push(`<li>${olMatch[1]}</li>`)
    } else {
      if (inUl) { result.push('</ul>'); inUl = false }
      if (inOl) { result.push('</ol>'); inOl = false }

      // Skip adding <br> inside <pre> blocks (already handled)
      if (line.includes('<pre') || line.includes('</pre>')) {
        result.push(line)
      } else if (line.trim() === '') {
        result.push('<br/>')
      } else {
        result.push(line)
      }
    }
  }

  if (inUl) result.push('</ul>')
  if (inOl) result.push('</ol>')

  // After escaping, because KaTeX emits HTML of its own.
  return restoreMath(result.join('\n'), spans, renderMath)
}
