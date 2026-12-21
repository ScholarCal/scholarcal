import type { JSONContent } from '@tiptap/core'

export const EMPTY_NOTE_DOCUMENT: JSONContent = {
  type: 'doc',
  content: [{ type: 'paragraph' }],
}

function cloneEmptyDocument(): JSONContent {
  return JSON.parse(JSON.stringify(EMPTY_NOTE_DOCUMENT)) as JSONContent
}

export function textToNoteDocument(text: string): JSONContent {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => ({
      type: 'paragraph',
      content: paragraph.split('\n').flatMap((line, index) => [
        ...(index > 0 ? [{ type: 'hardBreak' }] : []),
        ...(line ? [{ type: 'text', text: line }] : []),
      ]),
    }))

  return {
    type: 'doc',
    content: paragraphs.length > 0 ? paragraphs : [{ type: 'paragraph' }],
  }
}

export function normalizeNoteDocument(value: unknown, markdownFallback = ''): JSONContent {
  let candidate = value
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate)
    } catch {
      return textToNoteDocument(String(candidate))
    }
  }

  if (
    candidate
    && typeof candidate === 'object'
    && !Array.isArray(candidate)
    && (candidate as JSONContent).type === 'doc'
  ) {
    return candidate as JSONContent
  }

  return markdownFallback.trim() ? textToNoteDocument(markdownFallback) : cloneEmptyDocument()
}

export function isSafeNoteLink(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const href = value.trim()
  if (!href || href.length > 2_048 || /[\u0000-\u001f\u007f]/.test(href)) return false
  if (href.startsWith('/') || href.startsWith('#') || href.startsWith('?')) return true
  try {
    const url = new URL(href)
    return url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:'
  } catch {
    return false
  }
}

/**
 * Tiptap's Link extension serializes presentation-only `class` and `title`
 * attributes even when they are null. The canonical notes schema deliberately
 * accepts only portable, safe link attributes, so remove editor-only metadata
 * before a document enters autosave or local draft storage.
 */
export function sanitizeNoteDocumentForSave(value: unknown): JSONContent {
  const document = normalizeNoteDocument(value)

  const sanitizeNode = (node: JSONContent): JSONContent => {
    const marks = node.marks?.flatMap((mark) => {
      if (mark.type !== 'link') return [{ ...mark }]
      const href = mark.attrs?.href
      if (!isSafeNoteLink(href)) return []
      const target = mark.attrs?.target === '_blank' || mark.attrs?.target === '_self'
        ? mark.attrs.target
        : undefined
      return [{
        type: 'link',
        attrs: {
          href: href.trim(),
          ...(target ? { target } : {}),
          ...(target === '_blank' ? { rel: 'noopener noreferrer nofollow' } : {}),
        },
      }]
    })

    return {
      ...node,
      ...(marks ? { marks } : {}),
      ...(node.content ? { content: node.content.map(sanitizeNode) } : {}),
    }
  }

  return sanitizeNode(document)
}

function escapeMarkdownText(text: string): string {
  return text.replace(/([\\`*_[\]<>])/g, '\\$1')
}

function safeMarkdownHref(value: unknown): string | null {
  if (!isSafeNoteLink(value)) return null
  return value.trim().replace(/[()\s]/g, encodeURIComponent)
}

function renderTextNode(node: JSONContent): string {
  let value = escapeMarkdownText(node.text ?? '')
  for (const mark of node.marks ?? []) {
    switch (mark.type) {
      case 'code':
        value = `\`${(node.text ?? '').replace(/`/g, '\\`')}\``
        break
      case 'bold':
        value = `**${value}**`
        break
      case 'italic':
        value = `_${value}_`
        break
      case 'strike':
        value = `~~${value}~~`
        break
      case 'underline':
        value = `<u>${value}</u>`
        break
      case 'superscript':
        value = `<sup>${value}</sup>`
        break
      case 'subscript':
        value = `<sub>${value}</sub>`
        break
      case 'highlight':
        value = `==${value}==`
        break
      case 'link': {
        const href = safeMarkdownHref(mark.attrs?.href)
        if (href) value = `[${value}](${href})`
        break
      }
    }
  }
  return value
}

function renderInlineChildren(node: JSONContent): string {
  return (node.content ?? []).map((child) => {
    if (child.type === 'text') return renderTextNode(child)
    if (child.type === 'hardBreak') return '  \n'
    if (child.type === 'inlineMath') return `$${String(child.attrs?.latex ?? '')}$`
    return renderInlineChildren(child)
  }).join('')
}

function indentLines(value: string, prefix: string, continuation = '  '): string {
  return value
    .split('\n')
    .map((line, index) => `${index === 0 ? prefix : continuation}${line}`)
    .join('\n')
}

function renderListItem(node: JSONContent, prefix: string): string {
  const blocks = (node.content ?? []).map(renderBlock).filter(Boolean)
  return indentLines(blocks.join('\n\n'), prefix)
}

type MarkdownTableAlignment = 'left' | 'center' | 'right'

type MarkdownTableCell = {
  value: string
  alignment?: MarkdownTableAlignment
}

function tableCellAlignment(node: JSONContent): MarkdownTableAlignment | undefined {
  const cellAlignment = node.attrs?.align
  if (cellAlignment === 'left' || cellAlignment === 'center' || cellAlignment === 'right') return cellAlignment

  const blockAlignment = node.content?.find((child) => {
    const value = child.attrs?.textAlign
    return value === 'left' || value === 'center' || value === 'right'
  })?.attrs?.textAlign
  return blockAlignment === 'left' || blockAlignment === 'center' || blockAlignment === 'right'
    ? blockAlignment
    : undefined
}

function renderTableRowCells(row: JSONContent): MarkdownTableCell[] {
  return (row.content ?? []).flatMap((cell) => {
    const value = renderBlock(cell)
      .replace(/\|/g, '\\|')
      .replace(/\n+/g, ' ')
      .trim()
    const alignment = tableCellAlignment(cell)
    const colspan = Number.isInteger(cell.attrs?.colspan)
      ? Math.max(1, Number(cell.attrs?.colspan))
      : 1
    return [
      { value, ...(alignment ? { alignment } : {}) },
      ...Array.from({ length: colspan - 1 }, () => ({ value: '', ...(alignment ? { alignment } : {}) })),
    ]
  })
}

function tableDelimiter(alignment?: MarkdownTableAlignment): string {
  if (alignment === 'left') return ':---'
  if (alignment === 'center') return ':---:'
  if (alignment === 'right') return '---:'
  return '---'
}

function renderTable(node: JSONContent): string {
  const rows = (node.content ?? []).map(renderTableRowCells)
  const columnCount = Math.max(0, ...rows.map((row) => row.length))
  if (columnCount === 0) return ''

  const paddedRows: MarkdownTableCell[][] = rows.map((row) => [
    ...row,
    ...Array.from({ length: columnCount - row.length }, (): MarkdownTableCell => ({ value: '' })),
  ])
  const alignments = Array.from({ length: columnCount }, (_, column) =>
    paddedRows.map((row) => row[column]?.alignment).find(Boolean),
  )
  const renderRow = (cells: MarkdownTableCell[]) => `| ${cells.map((cell) => cell.value).join(' | ')} |`
  const delimiter = `| ${alignments.map(tableDelimiter).join(' | ')} |`
  return [renderRow(paddedRows[0]), delimiter, ...paddedRows.slice(1).map(renderRow)].join('\n')
}

function renderBlock(node: JSONContent): string {
  switch (node.type) {
    case 'doc':
      return (node.content ?? []).map(renderBlock).filter(Boolean).join('\n\n')
    case 'paragraph':
      return renderInlineChildren(node)
    case 'heading':
      return `${'#'.repeat(Math.max(1, Math.min(6, Number(node.attrs?.level) || 1)))} ${renderInlineChildren(node)}`
    case 'bulletList':
      return (node.content ?? []).map((child) => renderListItem(child, '- ')).join('\n')
    case 'orderedList': {
      const start = Math.max(1, Number(node.attrs?.start) || 1)
      return (node.content ?? []).map((child, index) => renderListItem(child, `${start + index}. `)).join('\n')
    }
    case 'taskList':
      return (node.content ?? []).map((child) => renderListItem(child, `- [${child.attrs?.checked ? 'x' : ' '}] `)).join('\n')
    case 'listItem':
    case 'taskItem':
      return (node.content ?? []).map(renderBlock).filter(Boolean).join('\n\n')
    case 'blockquote':
      return (node.content ?? [])
        .map(renderBlock)
        .filter(Boolean)
        .join('\n\n')
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
    case 'codeBlock': {
      const language = typeof node.attrs?.language === 'string' ? node.attrs.language : ''
      return `\`\`\`${language}\n${(node.content ?? []).map((child) => child.text ?? '').join('')}\n\`\`\``
    }
    case 'horizontalRule':
      return '---'
    case 'blockMath':
      return `$$\n${String(node.attrs?.latex ?? '')}\n$$`
    case 'table':
      return renderTable(node)
    case 'tableCell':
    case 'tableHeader':
      return (node.content ?? []).map(renderBlock).filter(Boolean).join(' ')
    case 'hardBreak':
      return '  \n'
    case 'text':
      return renderTextNode(node)
    default:
      return renderInlineChildren(node)
  }
}

export function noteDocumentToMarkdown(document: JSONContent): string {
  return renderBlock(normalizeNoteDocument(document)).trim()
}

export function noteDocumentPlainText(document: JSONContent): string {
  const output: string[] = []
  const visit = (node: JSONContent) => {
    if (node.type === 'text' && node.text) output.push(node.text)
    if ((node.type === 'inlineMath' || node.type === 'blockMath') && node.attrs?.latex) {
      output.push(String(node.attrs.latex))
    }
    for (const child of node.content ?? []) visit(child)
    if (['paragraph', 'heading', 'listItem', 'taskItem', 'blockMath'].includes(node.type ?? '')) output.push('\n')
  }
  visit(normalizeNoteDocument(document))
  return output.join(' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}
