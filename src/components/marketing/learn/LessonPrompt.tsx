'use client'

import React, { useState } from 'react'
import { Check, Copy } from 'lucide-react'

export function LessonPrompt({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  async function copy() {
    try { await navigator.clipboard.writeText(text); setState('copied') } catch { setState('failed') }
    window.setTimeout(() => setState('idle'), 2500)
  }
  return (
    <div className="mt-6 rounded-xl border bg-card/80 p-4">
      <p className="leading-7 text-foreground">{text}</p>
      <button type="button" onClick={() => void copy()}
        className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium outline-none hover:border-[#4F8CFF] focus-visible:ring-2 focus-visible:ring-[#4F8CFF]">
        {state === 'copied' ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
        <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Select the text to copy it' : 'Copy prompt'}</span>
      </button>
    </div>
  )
}
