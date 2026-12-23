'use client'

import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import type { JSONContent } from '@tiptap/core'
import Mathematics from '@tiptap/extension-mathematics'
import Highlight from '@tiptap/extension-highlight'
import Placeholder from '@tiptap/extension-placeholder'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { TableKit } from '@tiptap/extension-table'
import TaskItem from '@tiptap/extension-task-item'
import TaskList from '@tiptap/extension-task-list'
import TextAlign from '@tiptap/extension-text-align'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'

import { MathEquationDialog, SAFE_KATEX_OPTIONS, type MathEquationKind } from './MathEquationDialog'
import {
  isSafeNoteLink,
  noteDocumentToMarkdown,
  normalizeNoteDocument,
  sanitizeNoteDocumentForSave,
} from './noteDocument'
import { NoteToolbar } from './NoteToolbar'

type MathDialogState = {
  open: boolean
  editing: boolean
  latex: string
  kind: MathEquationKind
  pos?: number
}

export type NoteEditorHandle = {
  replaceDocument: (document: JSONContent) => void
  focus: () => void
}

export const NoteEditor = forwardRef<NoteEditorHandle, {
  initialContent: JSONContent
  onChange: (document: JSONContent, markdown: string) => void
  /** ORG-007: false for a note shared with the reader as view-only. */
  editable?: boolean
}>(({ initialContent, onChange, editable = true }, forwardedRef) => {
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const [mathDialog, setMathDialog] = useState<MathDialogState>({
    open: false,
    editing: false,
    latex: '',
    kind: 'inline',
  })

  const editor = useEditor({
    editable,
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: 'https',
          HTMLAttributes: { rel: 'noopener noreferrer nofollow' },
          isAllowedUri: (url) => isSafeNoteLink(url),
        },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit,
      Highlight.configure({ multicolor: true }),
      Superscript,
      Subscript,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Placeholder.configure({
        placeholder: 'Start typing your notes. Use the Equation button for visual math or LaTeX…',
      }),
      Mathematics.configure({
        katexOptions: SAFE_KATEX_OPTIONS,
        inlineOptions: {
          onClick: (node, pos) => setMathDialog({
            open: true,
            editing: true,
            latex: String(node.attrs.latex ?? ''),
            kind: 'inline',
            pos,
          }),
        },
        blockOptions: {
          onClick: (node, pos) => setMathDialog({
            open: true,
            editing: true,
            latex: String(node.attrs.latex ?? ''),
            kind: 'block',
            pos,
          }),
        },
      }),
    ],
    content: normalizeNoteDocument(initialContent),
    editorProps: {
      attributes: {
        class: 'scholarcal-note-prosemirror',
        'aria-label': 'Note body',
        spellcheck: 'true',
      },
    },
    onUpdate: ({ editor: updatedEditor }) => {
      const document = sanitizeNoteDocumentForSave(updatedEditor.getJSON())
      onChangeRef.current(document, noteDocumentToMarkdown(document))
    },
  }, [])

  useImperativeHandle(forwardedRef, () => ({
    replaceDocument(document) {
      editor?.commands.setContent(normalizeNoteDocument(document), { emitUpdate: false })
    },
    focus() {
      editor?.commands.focus('end')
    },
  }), [editor])

  if (!editor) {
    return <div className="grid min-h-[320px] place-items-center text-sm text-muted-foreground">Loading editor…</div>
  }

  const submitEquation = ({ latex, kind }: { latex: string; kind: MathEquationKind }) => {
    const current = mathDialog
    if (!current.editing || current.pos === undefined) {
      const chain = editor.chain().focus()
      if (kind === 'block') chain.insertBlockMath({ latex }).run()
      else chain.insertInlineMath({ latex }).run()
      return
    }

    if (current.kind === kind) {
      if (kind === 'block') editor.chain().focus().updateBlockMath({ latex, pos: current.pos }).run()
      else editor.chain().focus().updateInlineMath({ latex, pos: current.pos }).run()
      return
    }

    // The dialog locks layout while editing. Converting an inline node to a
    // block node in-place can otherwise invalidate its surrounding paragraph.
  }

  return (
    <div className="scholarcal-note-editor flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-background">
      {editable ? (
        <NoteToolbar
          editor={editor}
          onInsertEquation={() => setMathDialog({ open: true, editing: false, latex: '', kind: 'inline' })}
        />
      ) : null}
      <EditorContent editor={editor} className="min-h-0 flex-1 overflow-y-auto" />
      <MathEquationDialog
        open={mathDialog.open}
        initialLatex={mathDialog.latex}
        initialKind={mathDialog.kind}
        editing={mathDialog.editing}
        onOpenChange={(open) => setMathDialog((current) => ({ ...current, open }))}
        onSubmit={submitEquation}
      />
    </div>
  )
})

NoteEditor.displayName = 'NoteEditor'
