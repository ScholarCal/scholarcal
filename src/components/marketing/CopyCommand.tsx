'use client'

import React, { useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '../ui/button'

type CopyState = 'idle' | 'copied' | 'selected'

export function CopyCommand({ command, label }: { command: string; label: string }) {
  const codeRef = useRef<HTMLElement>(null)
  const [state, setState] = useState<CopyState>('idle')

  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      setState('copied')
      window.setTimeout(() => setState('idle'), 2000)
    } catch {
      // Clipboard access can be blocked. Select the text so it can be copied by hand.
      if (codeRef.current) window.getSelection()?.selectAllChildren(codeRef.current)
      setState('selected')
    }
  }

  return (
    <div className="flex items-center gap-2 rounded-lg border bg-muted/60 p-2 pl-4 text-foreground">
      <code ref={codeRef} className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap py-1 font-mono text-xs sm:text-sm">
        {command}
      </code>
      <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={copy} aria-label={`Copy the ${label} command`}>
        {state === 'copied' ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      </Button>
      <span className="sr-only" role="status" aria-live="polite">
        {state === 'copied' ? 'Copied.' : state === 'selected' ? 'Selected. Copy it by hand.' : ''}
      </span>
    </div>
  )
}
