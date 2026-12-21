'use client'

import type { Editor } from '@tiptap/react'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Braces,
  CheckSquare,
  Code2,
  Columns3,
  Heading1,
  Heading2,
  Highlighter,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  PanelTop,
  Plus,
  Quote,
  Redo2,
  Rows3,
  Sigma,
  Strikethrough,
  Subscript,
  Superscript,
  Table2,
  Trash2,
  Underline,
  Undo2,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import { isSafeNoteLink } from './noteDocument'
import {
  TiptapTableSurface,
  resolveNoteTableCommands,
  type NoteTableCommandId,
} from './noteTableCommands'

function ToolbarButton({
  label,
  active = false,
  disabled = false,
  destructive = false,
  onClick,
  children,
}: {
  label: string
  active?: boolean
  disabled?: boolean
  destructive?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant={active ? 'secondary' : 'ghost'}
          className={cn(
            'h-8 w-8 shrink-0',
            active && 'bg-secondary text-secondary-foreground',
            destructive && !disabled && 'text-destructive hover:text-destructive',
          )}
          aria-label={label}
          aria-pressed={active}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** A rows/columns glyph with the sign of what the button does in its corner. */
function CountIcon({ axis, sign }: { axis: 'row' | 'column'; sign: 'add' | 'remove' }) {
  const Axis = axis === 'row' ? Rows3 : Columns3
  const Sign = sign === 'add' ? Plus : Minus
  return (
    <span className="relative inline-flex h-4 w-4 items-center justify-center">
      <Axis className="h-4 w-4" />
      <Sign className="absolute -right-1.5 -top-1.5 h-2.5 w-2.5 stroke-[3]" />
    </span>
  )
}

const TABLE_COMMAND_ICONS: Record<NoteTableCommandId, React.ReactNode> = {
  addRowAfter: <CountIcon axis="row" sign="add" />,
  deleteRow: <CountIcon axis="row" sign="remove" />,
  addColumnAfter: <CountIcon axis="column" sign="add" />,
  deleteColumn: <CountIcon axis="column" sign="remove" />,
  toggleHeaderRow: <PanelTop className="h-4 w-4" />,
  deleteTable: <Trash2 className="h-4 w-4" />,
}

export function NoteToolbar({ editor, onInsertEquation }: { editor: Editor; onInsertEquation: () => void }) {
  // The editor re-renders the toolbar on every transaction, so reading the
  // selection here is enough to keep these controls in step with the cursor.
  const tableCommands = resolveNoteTableCommands(new TiptapTableSurface(editor))

  const setLink = () => {
    const previousUrl = editor.getAttributes('link').href as string | undefined
    const url = window.prompt('Link URL', previousUrl ?? 'https://')
    if (url === null) return
    if (!url.trim()) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
      return
    }
    if (!isSafeNoteLink(url.trim())) {
      window.alert('Use an http, https, mailto, relative, or in-page link.')
      return
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run()
  }

  return (
    <TooltipProvider delayDuration={350}>
      <div className="flex flex-wrap items-center gap-0.5 border-b bg-muted/20 px-2 py-1.5" role="toolbar" aria-label="Note formatting">
        <ToolbarButton label="Undo" disabled={!editor.can().chain().focus().undo().run()} onClick={() => editor.chain().focus().undo().run()}>
          <Undo2 className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Redo" disabled={!editor.can().chain().focus().redo().run()} onClick={() => editor.chain().focus().redo().run()}>
          <Redo2 className="h-4 w-4" />
        </ToolbarButton>
        <Separator orientation="vertical" className="mx-1 h-6" />

        <ToolbarButton label="Paragraph" active={editor.isActive('paragraph')} onClick={() => editor.chain().focus().setParagraph().run()}>
          <span className="text-xs font-semibold">P</span>
        </ToolbarButton>
        <ToolbarButton label="Heading 1" active={editor.isActive('heading', { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>
          <Heading1 className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Heading 2" active={editor.isActive('heading', { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
          <Heading2 className="h-4 w-4" />
        </ToolbarButton>
        <Separator orientation="vertical" className="mx-1 h-6" />

        <ToolbarButton label="Bold" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
          <Bold className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Italic" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <Italic className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Underline" active={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()}>
          <Underline className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Strikethrough" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}>
          <Strikethrough className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Highlight" active={editor.isActive('highlight')} onClick={() => editor.chain().focus().toggleHighlight({ color: '#fde68a' }).run()}>
          <Highlighter className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Superscript" active={editor.isActive('superscript')} onClick={() => editor.chain().focus().toggleSuperscript().run()}>
          <Superscript className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Subscript" active={editor.isActive('subscript')} onClick={() => editor.chain().focus().toggleSubscript().run()}>
          <Subscript className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Inline code" active={editor.isActive('code')} onClick={() => editor.chain().focus().toggleCode().run()}>
          <Code2 className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Code block" active={editor.isActive('codeBlock')} onClick={() => editor.chain().focus().toggleCodeBlock().run()}>
          <Braces className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Link" active={editor.isActive('link')} onClick={setLink}>
          <Link2 className="h-4 w-4" />
        </ToolbarButton>
        <Separator orientation="vertical" className="mx-1 h-6" />

        <ToolbarButton label="Bulleted list" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}>
          <List className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Numbered list" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
          <ListOrdered className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Task list" active={editor.isActive('taskList')} onClick={() => editor.chain().focus().toggleTaskList().run()}>
          <CheckSquare className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Block quote" active={editor.isActive('blockquote')} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
          <Quote className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Insert table" active={editor.isActive('table')} onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
          <Table2 className="h-4 w-4" />
        </ToolbarButton>

        {tableCommands.length > 0 && (
          <>
            <Separator orientation="vertical" className="mx-1 h-6" />
            <div className="flex items-center gap-0.5 rounded-md bg-background/70 px-1 py-0.5 ring-1 ring-border" role="group" aria-label="Table">
              {tableCommands.map((command) => (
                <ToolbarButton
                  key={command.id}
                  label={command.label}
                  disabled={!command.enabled}
                  destructive={command.destructive}
                  onClick={command.run}
                >
                  {TABLE_COMMAND_ICONS[command.id]}
                </ToolbarButton>
              ))}
            </div>
          </>
        )}
        <Separator orientation="vertical" className="mx-1 h-6" />

        <ToolbarButton label="Align left" active={editor.isActive({ textAlign: 'left' })} onClick={() => editor.chain().focus().setTextAlign('left').run()}>
          <AlignLeft className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Align center" active={editor.isActive({ textAlign: 'center' })} onClick={() => editor.chain().focus().setTextAlign('center').run()}>
          <AlignCenter className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton label="Align right" active={editor.isActive({ textAlign: 'right' })} onClick={() => editor.chain().focus().setTextAlign('right').run()}>
          <AlignRight className="h-4 w-4" />
        </ToolbarButton>

        <Button
          type="button"
          size="sm"
          variant="outline"
          className="ml-1 h-8 gap-1.5 px-2.5"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onInsertEquation}
        >
          <Sigma className="h-4 w-4" />
          Equation
        </Button>
      </div>
    </TooltipProvider>
  )
}
