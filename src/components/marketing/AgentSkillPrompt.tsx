'use client'

import React, { useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '../ui/button'
import { SCHOLARCAL_AGENT_HANDOFF } from '../../lib/agentSkillHandoff'

type CopyState = 'idle' | 'copied' | 'selected'

export function AgentSkillPrompt() {
  const promptRef = useRef<HTMLElement>(null)
  const [copyState, setCopyState] = useState<CopyState>('idle')

  function selectPrompt() {
    const prompt = promptRef.current
    if (!prompt) return

    const range = document.createRange()
    range.selectNodeContents(prompt)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    setCopyState('selected')
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(SCHOLARCAL_AGENT_HANDOFF)
      setCopyState('copied')
      window.setTimeout(() => setCopyState('idle'), 2000)
    } catch {
      // Some embedded browsers block clipboard access. Selecting the visible
      // prompt keeps the setup flow usable without hiding the failure.
      selectPrompt()
    }
  }

  return (
    <div className="rounded-xl border bg-card/50 p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">Copy and paste this into your agent’s chat</p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 shrink-0 gap-1.5"
          onClick={copyPrompt}
          aria-label="Copy ScholarCal setup prompt"
        >
          {copyState === 'copied' ? (
            <>
              <Check className="h-3.5 w-3.5 text-[#34D399]" aria-hidden="true" /> Copied
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              {copyState === 'selected' ? 'Selected' : 'Copy'}
            </>
          )}
        </Button>
      </div>
      <code
        ref={promptRef}
        className="mt-3 block whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-4 font-mono text-xs leading-relaxed sm:text-sm"
      >
        {SCHOLARCAL_AGENT_HANDOFF}
      </code>
      <p className="sr-only" role="status" aria-live="polite">
        {copyState === 'copied'
          ? 'ScholarCal setup prompt copied.'
          : copyState === 'selected'
            ? 'Clipboard access was unavailable. The setup prompt is selected for manual copying.'
            : ''}
      </p>
    </div>
  )
}
