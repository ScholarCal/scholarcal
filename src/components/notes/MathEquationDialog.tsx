'use client'

import { createElement, useEffect, useRef, useState } from 'react'
import katex, { type KatexOptions } from 'katex'
import { Braces, Keyboard, Sigma } from 'lucide-react'
import type { MathfieldElement } from 'mathlive'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'

import { EQUATION_PALETTE, type EquationPaletteItem } from './mathEquationPalette'

export type MathEquationKind = 'inline' | 'block'

export const SAFE_KATEX_OPTIONS: KatexOptions = {
  throwOnError: false,
  strict: 'warn',
  trust: false,
  maxExpand: 500,
  maxSize: 8,
  output: 'htmlAndMathml',
}

function EquationPaletteButton({
  entry,
  onInsert,
}: {
  entry: EquationPaletteItem
  onInsert: (entry: EquationPaletteItem) => void
}) {
  const markup = katex.renderToString(entry.previewLatex, {
    ...SAFE_KATEX_OPTIONS,
    displayMode: false,
  })

  return (
    <button
      type="button"
      className="scholarcal-equation-palette-button"
      aria-label={`Insert ${entry.label}`}
      title={`${entry.label} (${entry.latex})`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onInsert(entry)}
    >
      <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: markup }} />
      <span className="sr-only">{entry.label}</span>
    </button>
  )
}

function EquationPalette({ onInsert }: { onInsert: (entry: EquationPaletteItem) => void }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-muted/10">
      <Tabs defaultValue="basic" orientation="horizontal">
        <div className="border-b bg-muted/30 px-1.5 pt-1.5">
          <TabsList
            className="h-auto w-full justify-start gap-0.5 overflow-x-auto rounded-none bg-transparent p-0"
            aria-label="Equation symbol categories"
          >
            {EQUATION_PALETTE.map((category) => (
              <TabsTrigger
                key={category.id}
                value={category.id}
                className="shrink-0 rounded-t-md rounded-b-none px-3 py-2 text-xs shadow-none data-[state=active]:border data-[state=active]:border-b-background data-[state=active]:shadow-none"
              >
                {category.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        {EQUATION_PALETTE.map((category) => {
          const descriptionId = `scholarcal-equation-category-${category.id}`
          return (
            <TabsContent key={category.id} value={category.id} className="m-0 p-3">
              <p id={descriptionId} className="mb-2 text-xs text-muted-foreground">
                {category.description}
              </p>
              <div
                className="grid max-h-52 grid-cols-4 gap-1.5 overflow-y-auto p-0.5 min-[420px]:grid-cols-5 sm:grid-cols-8"
                role="group"
                aria-describedby={descriptionId}
                aria-label={`${category.label} equation symbols`}
              >
                {category.items.map((entry) => (
                  <EquationPaletteButton key={entry.id} entry={entry} onInsert={onInsert} />
                ))}
              </div>
            </TabsContent>
          )
        })}
      </Tabs>
    </div>
  )
}

function EquationPreview({ latex, kind }: { latex: string; kind: MathEquationKind }) {
  const previewRef = useRef<HTMLDivElement>(null)
  const [invalid, setInvalid] = useState(false)

  useEffect(() => {
    const preview = previewRef.current
    if (!preview) return
    if (!latex.trim()) {
      preview.replaceChildren()
      setInvalid(false)
      return
    }
    try {
      katex.render(latex, preview, {
        ...SAFE_KATEX_OPTIONS,
        displayMode: kind === 'block',
      })
      setInvalid(false)
    } catch {
      preview.textContent = latex
      setInvalid(true)
    }
  }, [kind, latex])

  return (
    <div className="rounded-md border bg-muted/30 p-3">
      <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Preview</p>
      <div
        ref={previewRef}
        className="min-h-12 overflow-x-auto text-center"
        aria-label={latex ? `Equation preview: ${latex}` : 'Equation preview'}
      />
      {invalid ? <p className="mt-2 text-xs text-destructive">Check the LaTeX syntax before inserting.</p> : null}
    </div>
  )
}

export function MathEquationDialog({
  open,
  initialLatex = '',
  initialKind = 'inline',
  editing = false,
  onOpenChange,
  onSubmit,
}: {
  open: boolean
  initialLatex?: string
  initialKind?: MathEquationKind
  editing?: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (value: { latex: string; kind: MathEquationKind }) => void
}) {
  const mathfieldRef = useRef<MathfieldElement | null>(null)
  const [mathLiveReady, setMathLiveReady] = useState(false)
  const [latex, setLatex] = useState(initialLatex)
  const [kind, setKind] = useState<MathEquationKind>(initialKind)

  useEffect(() => {
    if (!open) return
    setLatex(initialLatex)
    setKind(initialKind)
  }, [initialKind, initialLatex, open])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void import('mathlive').then(({ MathfieldElement }) => {
      // Fonts are bundled by the root stylesheet, and feedback sounds are not
      // needed in a notes editor. This prevents runtime CDN or relative fetches.
      MathfieldElement.fontsDirectory = null
      MathfieldElement.soundsDirectory = null
      if (!cancelled) setMathLiveReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [open])

  useEffect(() => {
    const mathfield = mathfieldRef.current
    if (!mathfield || !mathLiveReady) return
    if (mathfield.getValue('latex') !== latex) mathfield.setValue(latex)
  }, [latex, mathLiveReady])

  const bindMathfield = (element: Element | null) => {
    const mathfield = element as MathfieldElement | null
    mathfieldRef.current = mathfield
    if (!mathfield) return
    mathfield.smartMode = true
    mathfield.mathVirtualKeyboardPolicy = 'auto'
    mathfield.setAttribute('aria-label', 'Visual math equation editor')
    if (mathfield.getValue('latex') !== latex) mathfield.setValue(latex)
  }

  const insertSnippet = (snippet: string, template = false) => {
    const mathfield = mathfieldRef.current
    if (mathfield) {
      mathfield.insert(snippet, {
        insertionMode: 'replaceSelection',
        selectionMode: template ? 'placeholder' : 'after',
        focus: true,
        feedback: false,
      })
      setLatex(mathfield.getValue('latex'))
      mathfield.focus()
    } else {
      setLatex((current) => `${current}${snippet.replaceAll('#?', '{}')}`)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-4xl overflow-y-auto overflow-x-hidden p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sigma className="h-5 w-5" />
            {editing ? 'Edit equation' : 'Insert equation'}
          </DialogTitle>
          <DialogDescription>
            Build the equation visually or enter LaTeX directly. It stays editable inside your note.
          </DialogDescription>
        </DialogHeader>

        <div className="flex rounded-md border p-1" role="group" aria-label="Equation layout">
          <Button
            type="button"
            size="sm"
            variant={kind === 'inline' ? 'secondary' : 'ghost'}
            className="flex-1"
            disabled={editing}
            onClick={() => setKind('inline')}
          >
            Inline with text
          </Button>
          <Button
            type="button"
            size="sm"
            variant={kind === 'block' ? 'secondary' : 'ghost'}
            className="flex-1"
            disabled={editing}
            onClick={() => setKind('block')}
          >
            Display on its own line
          </Button>
        </div>
        {editing ? (
          <p className="-mt-2 text-xs text-muted-foreground">
            Delete and reinsert the equation to change between inline and display layout.
          </p>
        ) : null}

        <Tabs defaultValue="visual">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="visual" className="gap-2"><Keyboard className="h-4 w-4" /> Visual editor</TabsTrigger>
            <TabsTrigger value="latex" className="gap-2"><Braces className="h-4 w-4" /> LaTeX</TabsTrigger>
          </TabsList>
          <TabsContent value="visual" className="space-y-3">
            {mathLiveReady ? (
              <div className="scholarcal-math-field-shell">
                {createElement('math-field', {
                  ref: bindMathfield,
                  onInput: (event: Event) => {
                    setLatex((event.currentTarget as MathfieldElement).getValue('latex'))
                  },
                })}
              </div>
            ) : (
              <div className="grid min-h-20 place-items-center rounded-md border bg-muted/20 text-sm text-muted-foreground">
                Loading equation editor…
              </div>
            )}
            <EquationPalette
              onInsert={(entry) => insertSnippet(entry.latex, entry.template)}
            />
            <p className="text-xs text-muted-foreground">
              Select existing math before choosing a structure to replace it. Use Tab to move through the empty slots.
            </p>
          </TabsContent>
          <TabsContent value="latex" className="space-y-2">
            <label htmlFor="scholarcal-equation-latex" className="text-sm font-medium">LaTeX source</label>
            <Textarea
              id="scholarcal-equation-latex"
              value={latex}
              onChange={(event) => setLatex(event.target.value)}
              placeholder="e.g. \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}"
              className="min-h-28 font-mono text-sm"
              spellCheck={false}
            />
          </TabsContent>
        </Tabs>

        <EquationPreview latex={latex} kind={kind} />

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            type="button"
            disabled={!latex.trim()}
            onClick={() => {
              onSubmit({ latex: latex.trim(), kind })
              onOpenChange(false)
            }}
          >
            {editing ? 'Update equation' : 'Insert equation'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
