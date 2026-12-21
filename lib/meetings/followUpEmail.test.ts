import { describe, expect, it } from 'vitest'
import { followUpBodyFor, renderFollowUpEmail } from './followUpEmail'

const SUMMARY = [
  '## Overview',
  '- Isaac Golden met with Ethan for **career coaching**.',
  '- Discussed the music minor.',
  '',
  '## Next Steps',
  '1. Compare minors',
  '2. Ask the advisor about credits',
  '',
  'Closing <note> & thanks.',
].join('\r\n')

describe('renderFollowUpEmail', () => {
  it('TC-MTG-FUE-01: plain text has no raw markdown markers', () => {
    const { text } = renderFollowUpEmail(SUMMARY)
    expect(text).not.toMatch(/^#/m)
    expect(text).not.toContain('**')
    expect(text).not.toMatch(/^- /m)
    expect(text).toContain('Overview\n\n• Isaac Golden met with Ethan for career coaching.\n• Discussed the music minor.')
    expect(text).toContain('Next Steps\n\n1. Compare minors\n2. Ask the advisor about credits')
    expect(text).not.toContain('\r')
  })

  it('TC-MTG-FUE-02: html renders headings, lists and emphasis, and escapes content', () => {
    const { html } = renderFollowUpEmail(SUMMARY)
    expect(html).toContain('<h2>Overview</h2>')
    expect(html).toContain('<li>Isaac Golden met with Ethan for <strong>career coaching</strong>.</li>')
    expect(html).toContain('Closing &lt;note&gt; &amp; thanks.')
    expect(html).not.toContain('<note>')
  })
})

describe('followUpBodyFor', () => {
  it('TC-MTG-FUE-03: the follow-up body is the summary, never the generated draft', () => {
    const detail = { summary: { summary_markdown: 'Discussed launch dates', follow_up_email_draft: 'Thanks for attending' } }
    expect(followUpBodyFor(detail)).toBe('Discussed launch dates')
  })

  it('TC-MTG-FUE-04: no summary means no body (send is blocked)', () => {
    expect(followUpBodyFor({ summary: { summary_markdown: '  ' } })).toBeNull()
    expect(followUpBodyFor(null)).toBeNull()
  })

  it('TC-MTG-FUE-05: code spans keep literal operators in text and html', () => {
    const { text, html } = renderFollowUpEmail('- Compare `2**3` and `3**2` with **care**')
    expect(text).toBe('• Compare 2**3 and 3**2 with care')
    expect(html).toContain('<code>2**3</code> and <code>3**2</code> with <strong>care</strong>')
  })

  it('TC-MTG-FUE-06: links keep working when the label contains code', () => {
    const { text, html } = renderFollowUpEmail('See [the `foo()` docs](https://example.com/a) and [**bold** link](https://example.com/b)')
    expect(text).toBe('See the foo() docs (https://example.com/a) and bold link (https://example.com/b)')
    expect(html).toContain('<a href="https://example.com/a">the <code>foo()</code> docs</a>')
    expect(html).toContain('<a href="https://example.com/b"><strong>bold</strong> link</a>')
  })

  it('TC-MTG-FUE-07: links inside emphasis and code inside links both render', () => {
    const { text, html } = renderFollowUpEmail('**see [the docs](https://example.com/d)** and `[not](a link)`')
    expect(html).toContain('<strong>see <a href="https://example.com/d">the docs</a></strong>')
    expect(html).toContain('<code>[not](a link)</code>')
    expect(text).toBe('see the docs (https://example.com/d) and [not](a link)')
  })

  it('TC-MTG-FUE-08: raw HTML and non-http links from the summary are neutralised', () => {
    const { html } = renderFollowUpEmail('Hi <script>alert(1)</script> [x](javascript:alert(1))')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('javascript:')
  })

  it('TC-MTG-FUE-09: task items keep their status and nested siblings share one indent', () => {
    const { text } = renderFollowUpEmail('- [x] Done\n- [ ] Pending\n- Parent\n  - Child A\n  - Child B')
    expect(text).toBe('• [x] Done\n• [ ] Pending\n• Parent\n  • Child A\n  • Child B')
  })

  it('TC-MTG-FUE-10: images only load over https; others fall back to alt text', () => {
    const { html } = renderFollowUpEmail('![notes](javascript:alert(1)) ![board](http://x.test/a.png) ![ok](https://x.test/b.png)')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('src="http://')
    expect(html).toContain('notes')
    expect(html).toContain('src="https://x.test/b.png"')
  })
})
