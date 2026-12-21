import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AgentSkillPrompt } from './AgentSkillPrompt'
import { SCHOLARCAL_AGENT_HANDOFF } from '../../lib/agentSkillHandoff'

describe('AgentSkillPrompt', () => {
  it('renders the complete handoff as selectable text with an explicit copy action', () => {
    const html = renderToStaticMarkup(<AgentSkillPrompt />)

    expect(html).toContain('Copy and paste this into your agent')
    expect(html).toContain('aria-label="Copy ScholarCal setup prompt"')
    expect(html).toContain(SCHOLARCAL_AGENT_HANDOFF)
  })
})
