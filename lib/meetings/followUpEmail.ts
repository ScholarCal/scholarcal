import { Lexer, Marked, type Token, type Tokens } from 'marked'

/**
 * Turn a meeting summary (markdown) into a follow-up email.
 *
 * The follow-up sends the summary itself (MTG-011). Sent raw, the markdown
 * showed up as literal "## Overview", "- " and "**" characters, so this renders
 * the same content as a clean plain-text part and an HTML part. A real
 * markdown parser (marked) handles nesting such as code inside links or links
 * inside emphasis; raw HTML in the summary is escaped, never passed through.
 */

export type FollowUpEmail = { text: string; html: string }

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const markdown = new Marked({ gfm: true, breaks: false, async: false })
markdown.use({
  renderer: {
    // Summaries are model output; never let embedded HTML through.
    html(token: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(token.text)
    },
    // An image whose source was rejected becomes its alt text.
    image(token: Tokens.Image) {
      if (!token.href) return escapeHtml(token.text)
      return false
    },
  },
  walkTokens(token: Token) {
    // Only http(s) and mailto links stay clickable; images only load over https.
    if (token.type === 'link' && !/^(https?:|mailto:)/i.test(token.href)) {
      token.href = ''
    }
    if (token.type === 'image' && !/^https:/i.test(token.href)) {
      token.href = ''
    }
  },
})

function inlineText(tokens: Token[] | undefined): string {
  if (!tokens) return ''
  return tokens.map((token) => {
    switch (token.type) {
      case 'link': {
        const label = inlineText((token as Tokens.Link).tokens)
        const href = (token as Tokens.Link).href
        return href && href !== label ? `${label} (${href})` : label
      }
      case 'codespan':
        return (token as Tokens.Codespan).text
      case 'br':
        return '\n'
      case 'html':
      case 'tag':
        return (token as Tokens.HTML).text
      case 'image':
        return (token as Tokens.Image).text
      default: {
        const nested = (token as { tokens?: Token[] }).tokens
        if (nested && nested.length) return inlineText(nested)
        return decodeEntities((token as { text?: string }).text ?? (token as { raw?: string }).raw ?? '')
      }
    }
  }).join('')
}

function decodeEntities(text: string): string {
  return text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

function blockText(tokens: Token[]): string[] {
  const out: string[] = []
  for (const token of tokens) {
    switch (token.type) {
      case 'heading':
      case 'paragraph':
        out.push(inlineText((token as Tokens.Heading | Tokens.Paragraph).tokens))
        break
      case 'list': {
        const list = token as Tokens.List
        const start = typeof list.start === 'number' ? list.start : 1
        const lines = list.items.map((item, index) => {
          const bullet = list.ordered ? `${start + index}.` : '•'
          const marker = item.task ? `${bullet} [${item.checked ? 'x' : ' '}]` : bullet
          // Render the item's own blocks unindented, then indent every
          // continuation line (including nested lists) by one level.
          const [first, ...rest] = blockText(item.tokens.filter((t) => t.type !== 'checkbox'))
          const continuation = rest.join('\n').split('\n').filter((line) => line.length > 0).map((line) => `  ${line}`)
          return [`${marker} ${first ?? ''}`, ...continuation].join('\n')
        })
        out.push(lines.join('\n'))
        break
      }
      case 'text': {
        const text = token as Tokens.Text
        out.push(text.tokens ? inlineText(text.tokens) : decodeEntities(text.text))
        break
      }
      case 'code':
        out.push((token as Tokens.Code).text)
        break
      case 'blockquote':
        out.push(...blockText((token as Tokens.Blockquote).tokens).map((line) => `> ${line}`))
        break
      case 'hr':
        out.push('---')
        break
      case 'space':
        break
      default:
        if ((token as { raw?: string }).raw?.trim()) out.push((token as { raw: string }).raw.trim())
    }
  }
  return out
}

export function renderFollowUpEmail(summaryMarkdown: string): FollowUpEmail {
  const normalized = summaryMarkdown.replace(/\r\n?/g, '\n').trim()
  const tokens = Lexer.lex(normalized, { gfm: true })
  // Tight list items (no blank lines between them) join with single newlines;
  // blocks are separated by one blank line.
  const text = blockText(tokens).filter((block) => block.trim()).join('\n\n')
  const body = markdown.parse(normalized) as string
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222">${body}</div>`
  return { text, html }
}

/**
 * What the Meetings page sends: the meeting's summary. Returns null when there
 * is no summary, so the page blocks the send instead of mailing filler text.
 */
export function followUpBodyFor(detail: { summary?: { summary_markdown?: string | null } | null } | null | undefined): string | null {
  const body = detail?.summary?.summary_markdown?.trim()
  return body ? body : null
}
