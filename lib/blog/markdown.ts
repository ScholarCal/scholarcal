import { Marked, type Token, type Tokens } from 'marked'

/**
 * Markdown → HTML for blog posts (BLG-004).
 *
 * Post bodies are written by an automated publisher, so they are treated as
 * untrusted: raw HTML in the markdown is escaped (never passed through), links
 * keep only http(s), mailto, site-relative and #anchor targets, and images load
 * only over https or from this site. A markdown `# H1` becomes an h2 because
 * the page already renders the post title as its one h1.
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const SAFE_LINK = /^(https?:\/\/|mailto:|\/(?!\/)|#)/i
const SAFE_IMAGE = /^(https:\/\/|\/(?!\/))/i

const blogMarkdown = new Marked({ gfm: true, breaks: false, async: false })
blogMarkdown.use({
  renderer: {
    html(token: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(token.text)
    },
    heading(this: { parser: { parseInline(tokens: Token[]): string } }, token: Tokens.Heading) {
      const level = Math.min(Math.max(token.depth, 2), 6)
      return `<h${level}>${this.parser.parseInline(token.tokens)}</h${level}>\n`
    },
    link(this: { parser: { parseInline(tokens: Token[]): string } }, token: Tokens.Link) {
      if (!token.href) return this.parser.parseInline(token.tokens)
      return false
    },
    image(token: Tokens.Image) {
      if (!token.href) return escapeHtml(token.text)
      return false
    },
  },
  walkTokens(token: Token) {
    if (token.type === 'link' && !SAFE_LINK.test(token.href.trim())) token.href = ''
    if (token.type === 'image' && !SAFE_IMAGE.test(token.href.trim())) token.href = ''
  },
})

export function renderBlogMarkdown(markdown: string): string {
  return blogMarkdown.parse(markdown ?? '') as string
}
