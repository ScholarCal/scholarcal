import { describe, expect, it } from 'vitest'
import { buildSummaryPrompt, parseSummaryResponse, type EmailForSummary } from './summarizer'

function makeEmail(overrides: Partial<EmailForSummary> = {}): EmailForSummary {
  return {
    fromEmail: 'sender@example.com',
    fromName: 'Sender',
    subject: 'Test Subject',
    bodyPreview: 'This is the email body.',
    snippet: 'This is the snippet.',
    ...overrides,
  }
}

describe('buildSummaryPrompt', () => {
  it('TC-SM-01: includes from, subject, and body', () => {
    const prompt = buildSummaryPrompt(
      makeEmail({ fromName: 'Alice', subject: 'Project Update', bodyPreview: 'The project is on track.' })
    )
    expect(prompt).toContain('Alice')
    expect(prompt).toContain('Project Update')
    expect(prompt).toContain('The project is on track.')
  })

  it('TC-SM-02: truncates long body to 1000 chars', () => {
    const longBody = 'A'.repeat(2000)
    const prompt = buildSummaryPrompt(makeEmail({ bodyPreview: longBody }))
    // The prompt should contain at most 1000 A's from the body
    const bodyMatch = prompt.match(/Body: (A+)/)
    expect(bodyMatch).not.toBeNull()
    expect(bodyMatch![1].length).toBe(1000)
  })

  it('TC-SM-03: falls back to snippet when bodyPreview is null', () => {
    const prompt = buildSummaryPrompt(makeEmail({ bodyPreview: null, snippet: 'Snippet content here' }))
    expect(prompt).toContain('Snippet content here')
  })
})

describe('parseSummaryResponse', () => {
  it('TC-SM-04: valid response → summary + action items', () => {
    const response = '{"summary":"Project is on track","actionItems":["Review PR","Update docs"]}'
    const result = parseSummaryResponse(response)
    expect(result).not.toBeNull()
    expect(result!.summary).toBe('Project is on track')
    expect(result!.actionItems).toEqual(['Review PR', 'Update docs'])
  })

  it('TC-SM-05: invalid response → null', () => {
    expect(parseSummaryResponse('not valid json')).toBeNull()
    expect(parseSummaryResponse('no json here at all')).toBeNull()
  })

  it('TC-SM-06: missing actionItems → defaults to empty array', () => {
    const response = '{"summary":"Quick update"}'
    const result = parseSummaryResponse(response)
    expect(result).not.toBeNull()
    expect(result!.actionItems).toEqual([])
  })
})
