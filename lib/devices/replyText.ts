import { marked, type Token } from 'marked'

// Render text only. Never inject HTML or load remote images from agent output.
export function replyText(source: string, preview = false): string {
  function render(tokens: Token[]): string {
    return tokens.map(token => {
      switch (token.type) {
        case 'table':
          return token.rows.map((row: { tokens: Token[] }[]) => row.map((cell, i) =>
            [render(token.header[i].tokens), render(cell.tokens)].filter(Boolean).join(': ')
          ).join(' · ')).join('\n') + '\n'
        case 'list':
          return token.items.map((item: { tokens: Token[] }) => '• ' + render(item.tokens)).join('\n') + '\n'
        case 'link':
          return (token.tokens ? render(token.tokens) : token.text) + (preview || token.text === token.href ? '' : ' (' + token.href + ')')
        case 'html': return preview ? '' : token.raw
        case 'space': case 'br': case 'hr': return '\n'
        case 'code': return token.text + '\n'
        default:
          if ('tokens' in token && token.tokens) return render(token.tokens) + (['paragraph', 'heading', 'blockquote'].includes(token.type) ? '\n' : '')
          return 'text' in token ? token.text : token.raw
      }
    }).join('')
  }
  return render(marked.lexer(source)).trim()
}
