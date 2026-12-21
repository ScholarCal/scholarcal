export const NOTE_DOCUMENT_SCHEMA_VERSION = 1
// Existing lecture-note imports allowed 500k Unicode characters. A 2.5 MB
// ceiling keeps those notes editable without opening an unbounded JSON path.
export const MAX_NOTE_DOCUMENT_BYTES = 2_500_000
export const MAX_NOTE_DOCUMENT_NODES = 20_000
export const MAX_NOTE_DOCUMENT_DEPTH = 48
export const MAX_NOTE_TEXT_LENGTH = 1_000_000
export const MAX_NOTE_FORMULA_LENGTH = 10_000

export type NoteMark = {
  type: string
  attrs?: Record<string, unknown>
}

export type NoteDocumentNode = {
  type: string
  attrs?: Record<string, unknown>
  content?: NoteDocumentNode[]
  marks?: NoteMark[]
  text?: string
}

export type NoteDocument = NoteDocumentNode & { type: 'doc' }

export class NoteDocumentValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NoteDocumentValidationError'
  }
}

export const EMPTY_NOTE_DOCUMENT: NoteDocument = Object.freeze({
  type: 'doc',
  content: [Object.freeze({ type: 'paragraph' })],
}) as NoteDocument

const NODE_TYPES = new Set([
  'doc',
  'paragraph',
  'heading',
  'text',
  'hardBreak',
  'horizontalRule',
  'blockquote',
  'bulletList',
  'orderedList',
  'listItem',
  'taskList',
  'taskItem',
  'codeBlock',
  'inlineMath',
  'blockMath',
  'table',
  'tableRow',
  'tableHeader',
  'tableCell',
])

const MARK_TYPES = new Set([
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'superscript',
  'subscript',
  'link',
  'highlight',
])

const BLOCK_TYPES = new Set([
  'paragraph',
  'heading',
  'horizontalRule',
  'blockquote',
  'bulletList',
  'orderedList',
  'taskList',
  'codeBlock',
  'blockMath',
  'table',
])

const INLINE_TYPES = new Set(['text', 'hardBreak', 'inlineMath'])
const ALIGNMENTS = new Set(['left', 'center', 'right', 'justify'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function assertOnlyKeys(value: Record<string, unknown>, allowed: Set<string>, context: string) {
  const unknown = Object.keys(value).find((key) => !allowed.has(key))
  if (unknown) throw new NoteDocumentValidationError(`${context} contains unsupported field "${unknown}"`)
}

function normalizedTextAlign(attrs: Record<string, unknown> | undefined, context: string) {
  if (!attrs) return undefined
  assertOnlyKeys(attrs, new Set(['textAlign']), `${context}.attrs`)
  const textAlign = attrs.textAlign
  if (textAlign === undefined || textAlign === null) return undefined
  if (typeof textAlign !== 'string' || !ALIGNMENTS.has(textAlign)) {
    throw new NoteDocumentValidationError(`${context}.attrs.textAlign is invalid`)
  }
  return { textAlign }
}

export function isSafeNoteLink(href: string): boolean {
  if (!href || href.length > 2_048 || /[\u0000-\u001f\u007f]/.test(href)) return false
  if (href.startsWith('/') || href.startsWith('#') || href.startsWith('?')) return true
  try {
    const url = new URL(href)
    return url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:'
  } catch {
    return false
  }
}

function normalizeMark(value: unknown, context: string): NoteMark {
  if (!isRecord(value)) throw new NoteDocumentValidationError(`${context} must be an object`)
  assertOnlyKeys(value, new Set(['type', 'attrs']), context)
  if (typeof value.type !== 'string' || !MARK_TYPES.has(value.type)) {
    throw new NoteDocumentValidationError(`${context}.type is unsupported`)
  }

  if (value.type === 'link') {
    if (!isRecord(value.attrs)) throw new NoteDocumentValidationError(`${context}.attrs is required`)
    // Link emits nullable class/title fields even when the editor did not set
    // them. Accept those wire fields, then strip them from canonical storage.
    assertOnlyKeys(value.attrs, new Set(['href', 'target', 'rel', 'class', 'title']), `${context}.attrs`)
    const href = value.attrs.href
    if (typeof href !== 'string' || !isSafeNoteLink(href)) {
      throw new NoteDocumentValidationError(`${context}.attrs.href is unsafe`)
    }
    const target = value.attrs.target
    if (target !== undefined && target !== null && target !== '_blank' && target !== '_self') {
      throw new NoteDocumentValidationError(`${context}.attrs.target is invalid`)
    }
    for (const optional of ['class', 'title'] as const) {
      const optionalValue = value.attrs[optional]
      if (optionalValue !== undefined && optionalValue !== null && (typeof optionalValue !== 'string' || optionalValue.length > 500 || /[\u0000-\u001f\u007f]/.test(optionalValue))) {
        throw new NoteDocumentValidationError(`${context}.attrs.${optional} is invalid`)
      }
    }
    return {
      type: 'link',
      attrs: {
        href,
        ...(target ? { target } : {}),
        ...(target === '_blank' ? { rel: 'noopener noreferrer nofollow' } : {}),
      },
    }
  }

  if (value.type === 'highlight') {
    if (value.attrs === undefined) return { type: 'highlight' }
    if (!isRecord(value.attrs)) throw new NoteDocumentValidationError(`${context}.attrs must be an object`)
    assertOnlyKeys(value.attrs, new Set(['color']), `${context}.attrs`)
    const color = value.attrs.color
    if (color !== undefined && color !== null && (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color))) {
      throw new NoteDocumentValidationError(`${context}.attrs.color is invalid`)
    }
    return { type: 'highlight', ...(typeof color === 'string' ? { attrs: { color } } : {}) }
  }

  if (value.attrs !== undefined && (!isRecord(value.attrs) || Object.keys(value.attrs).length > 0)) {
    throw new NoteDocumentValidationError(`${context}.attrs is not supported for ${value.type}`)
  }
  return { type: value.type }
}

function normalizeNodeAttrs(type: string, value: unknown, context: string): Record<string, unknown> | undefined {
  const attrs = value === undefined ? undefined : value
  if (attrs !== undefined && !isRecord(attrs)) {
    throw new NoteDocumentValidationError(`${context}.attrs must be an object`)
  }
  const record = attrs as Record<string, unknown> | undefined

  if (type === 'paragraph') return normalizedTextAlign(record, context)
  if (type === 'heading') {
    if (!record) throw new NoteDocumentValidationError(`${context}.attrs.level is required`)
    assertOnlyKeys(record, new Set(['level', 'textAlign']), `${context}.attrs`)
    if (!Number.isInteger(record.level) || Number(record.level) < 1 || Number(record.level) > 6) {
      throw new NoteDocumentValidationError(`${context}.attrs.level must be between 1 and 6`)
    }
    const textAlign = record.textAlign
    if (textAlign !== undefined && textAlign !== null && (typeof textAlign !== 'string' || !ALIGNMENTS.has(textAlign))) {
      throw new NoteDocumentValidationError(`${context}.attrs.textAlign is invalid`)
    }
    return { level: Number(record.level), ...(typeof textAlign === 'string' ? { textAlign } : {}) }
  }
  if (type === 'orderedList') {
    if (!record) return undefined
    assertOnlyKeys(record, new Set(['start', 'type']), `${context}.attrs`)
    if (record.start !== undefined && (!Number.isInteger(record.start) || Number(record.start) < 1 || Number(record.start) > 1_000_000)) {
      throw new NoteDocumentValidationError(`${context}.attrs.start is invalid`)
    }
    const listType = record.type
    if (listType !== undefined && listType !== null && (typeof listType !== 'string' || !new Set(['1', 'a', 'A', 'i', 'I']).has(listType))) {
      throw new NoteDocumentValidationError(`${context}.attrs.type is invalid`)
    }
    return {
      ...(record.start === undefined ? {} : { start: Number(record.start) }),
      ...(typeof listType === 'string' ? { type: listType } : {}),
    }
  }
  if (type === 'taskItem') {
    if (!record) return { checked: false }
    assertOnlyKeys(record, new Set(['checked']), `${context}.attrs`)
    if (record.checked !== undefined && typeof record.checked !== 'boolean') {
      throw new NoteDocumentValidationError(`${context}.attrs.checked must be boolean`)
    }
    return { checked: record.checked === true }
  }
  if (type === 'codeBlock') {
    if (!record) return undefined
    assertOnlyKeys(record, new Set(['language']), `${context}.attrs`)
    const language = record.language
    if (language !== undefined && language !== null && (typeof language !== 'string' || language.length > 64 || !/^[\w.+#-]*$/.test(language))) {
      throw new NoteDocumentValidationError(`${context}.attrs.language is invalid`)
    }
    return typeof language === 'string' && language ? { language } : undefined
  }
  if (type === 'inlineMath' || type === 'blockMath') {
    if (!record) throw new NoteDocumentValidationError(`${context}.attrs.latex is required`)
    assertOnlyKeys(record, new Set(['latex']), `${context}.attrs`)
    if (typeof record.latex !== 'string' || !record.latex.trim() || record.latex.length > MAX_NOTE_FORMULA_LENGTH) {
      throw new NoteDocumentValidationError(`${context}.attrs.latex is invalid or too long`)
    }
    return { latex: record.latex }
  }
  if (type === 'tableCell' || type === 'tableHeader') {
    if (!record) return undefined
    // TableKit includes `align: null` on every cell by default. Preserve an
    // explicitly selected alignment, but strip the nullable editor default
    // from canonical storage just like the other default cell attributes.
    assertOnlyKeys(record, new Set(['colspan', 'rowspan', 'colwidth', 'align']), `${context}.attrs`)
    const colspan = record.colspan ?? 1
    const rowspan = record.rowspan ?? 1
    if (!Number.isInteger(colspan) || Number(colspan) < 1 || Number(colspan) > 100) {
      throw new NoteDocumentValidationError(`${context}.attrs.colspan is invalid`)
    }
    if (!Number.isInteger(rowspan) || Number(rowspan) < 1 || Number(rowspan) > 100) {
      throw new NoteDocumentValidationError(`${context}.attrs.rowspan is invalid`)
    }
    let colwidth: number[] | null = null
    if (record.colwidth !== undefined && record.colwidth !== null) {
      if (!Array.isArray(record.colwidth) || record.colwidth.length > 100 || record.colwidth.some((width) => !Number.isInteger(width) || width < 0 || width > 100_000)) {
        throw new NoteDocumentValidationError(`${context}.attrs.colwidth is invalid`)
      }
      colwidth = record.colwidth.map(Number)
    }
    const align = record.align
    if (align !== undefined && align !== null && (typeof align !== 'string' || !ALIGNMENTS.has(align))) {
      throw new NoteDocumentValidationError(`${context}.attrs.align is invalid`)
    }
    return {
      ...(Number(colspan) !== 1 ? { colspan: Number(colspan) } : {}),
      ...(Number(rowspan) !== 1 ? { rowspan: Number(rowspan) } : {}),
      ...(colwidth ? { colwidth } : {}),
      ...(typeof align === 'string' ? { align } : {}),
    }
  }

  if (record && Object.keys(record).length > 0) {
    throw new NoteDocumentValidationError(`${context}.attrs is not supported for ${type}`)
  }
  return undefined
}

function assertChildType(parentType: string, childType: string, context: string) {
  let allowed: Set<string>
  switch (parentType) {
    case 'doc': allowed = BLOCK_TYPES; break
    case 'paragraph':
    case 'heading': allowed = INLINE_TYPES; break
    case 'codeBlock': allowed = new Set(['text']); break
    case 'bulletList':
    case 'orderedList': allowed = new Set(['listItem']); break
    case 'taskList': allowed = new Set(['taskItem']); break
    case 'listItem':
    case 'taskItem':
    case 'blockquote':
    case 'tableCell':
    case 'tableHeader': allowed = BLOCK_TYPES; break
    case 'table': allowed = new Set(['tableRow']); break
    case 'tableRow': allowed = new Set(['tableCell', 'tableHeader']); break
    default: allowed = new Set()
  }
  if (!allowed.has(childType)) {
    throw new NoteDocumentValidationError(`${context} cannot contain ${childType}`)
  }
}

type TraversalState = { nodes: number; textLength: number }

function normalizeNode(value: unknown, depth: number, state: TraversalState, context: string): NoteDocumentNode {
  if (depth > MAX_NOTE_DOCUMENT_DEPTH) throw new NoteDocumentValidationError('Note document is nested too deeply')
  if (!isRecord(value)) throw new NoteDocumentValidationError(`${context} must be an object`)
  assertOnlyKeys(value, new Set(['type', 'attrs', 'content', 'marks', 'text']), context)
  if (typeof value.type !== 'string' || !NODE_TYPES.has(value.type)) {
    throw new NoteDocumentValidationError(`${context}.type is unsupported`)
  }

  state.nodes += 1
  if (state.nodes > MAX_NOTE_DOCUMENT_NODES) throw new NoteDocumentValidationError('Note document has too many nodes')

  const type = value.type
  if (type === 'text') {
    if (typeof value.text !== 'string' || value.text.length === 0) {
      throw new NoteDocumentValidationError(`${context}.text must be non-empty`)
    }
    if (value.attrs !== undefined || value.content !== undefined) {
      throw new NoteDocumentValidationError(`${context} text node contains unsupported structure`)
    }
    state.textLength += value.text.length
    if (state.textLength > MAX_NOTE_TEXT_LENGTH) throw new NoteDocumentValidationError('Note text is too long')

    let marks: NoteMark[] | undefined
    if (value.marks !== undefined) {
      if (!Array.isArray(value.marks) || value.marks.length > 16) {
        throw new NoteDocumentValidationError(`${context}.marks is invalid`)
      }
      marks = value.marks.map((mark, index) => normalizeMark(mark, `${context}.marks[${index}]`))
      const markTypes = new Set(marks.map((mark) => mark.type))
      if (markTypes.size !== marks.length) {
        throw new NoteDocumentValidationError(`${context}.marks contains duplicates`)
      }
      // These exclusions match the Tiptap mark schemas. Accepting combinations
      // the editor can never produce makes stored JSON impossible to restore
      // faithfully and can yield ambiguous Markdown during export.
      if (markTypes.has('code') && markTypes.size > 1) {
        throw new NoteDocumentValidationError(`${context}.marks code cannot be combined with other marks`)
      }
      if (markTypes.has('superscript') && markTypes.has('subscript')) {
        throw new NoteDocumentValidationError(`${context}.marks superscript and subscript are mutually exclusive`)
      }
    }
    return { type: 'text', text: value.text, ...(marks?.length ? { marks } : {}) }
  }

  if (value.text !== undefined || value.marks !== undefined) {
    throw new NoteDocumentValidationError(`${context} may not contain text or marks directly`)
  }

  const attrs = normalizeNodeAttrs(type, value.attrs, context)
  const leaf = type === 'hardBreak' || type === 'horizontalRule' || type === 'inlineMath' || type === 'blockMath'
  if (leaf && value.content !== undefined) {
    throw new NoteDocumentValidationError(`${context} is a leaf node`)
  }

  let content: NoteDocumentNode[] | undefined
  if (!leaf && value.content !== undefined) {
    if (!Array.isArray(value.content)) throw new NoteDocumentValidationError(`${context}.content must be an array`)
    content = value.content.map((child, index) => {
      const normalized = normalizeNode(child, depth + 1, state, `${context}.content[${index}]`)
      assertChildType(type, normalized.type, context)
      if (type === 'codeBlock' && normalized.marks?.length) {
        throw new NoteDocumentValidationError(`${context} text inside codeBlock may not have marks`)
      }
      return normalized
    })
  }

  if ((type === 'bulletList' || type === 'orderedList' || type === 'taskList' || type === 'table' || type === 'tableRow') && !content?.length) {
    throw new NoteDocumentValidationError(`${context}.content may not be empty`)
  }
  if ((type === 'blockquote' || type === 'tableCell' || type === 'tableHeader') && !content?.length) {
    throw new NoteDocumentValidationError(`${context}.content may not be empty`)
  }
  if (type === 'listItem' || type === 'taskItem') {
    if (!content?.length) throw new NoteDocumentValidationError(`${context}.content may not be empty`)
    if (content[0].type !== 'paragraph') {
      throw new NoteDocumentValidationError(`${context}.content must start with a paragraph`)
    }
  }

  return { type, ...(attrs && Object.keys(attrs).length ? { attrs } : {}), ...(content?.length ? { content } : {}) }
}

export function normalizeNoteDocument(input: unknown): NoteDocument {
  let serialized: string
  try {
    serialized = JSON.stringify(input)
  } catch {
    throw new NoteDocumentValidationError('Note document must be JSON serializable')
  }
  if (serialized === undefined || Buffer.byteLength(serialized, 'utf8') > MAX_NOTE_DOCUMENT_BYTES) {
    throw new NoteDocumentValidationError('Note document is too large')
  }

  const state = { nodes: 0, textLength: 0 }
  const normalized = normalizeNode(input, 0, state, 'document')
  if (normalized.type !== 'doc') throw new NoteDocumentValidationError('Note document root must be doc')
  if (normalized.attrs || normalized.text || normalized.marks) {
    throw new NoteDocumentValidationError('Note document root is invalid')
  }
  if (!normalized.content?.length) {
    return { type: 'doc', content: [{ type: 'paragraph' }] }
  }
  return normalized as NoteDocument
}

function plainTextForNode(node: NoteDocumentNode): string {
  switch (node.type) {
    case 'text': return node.text ?? ''
    case 'inlineMath': return `$${String(node.attrs?.latex ?? '')}$`
    case 'blockMath': return `$$${String(node.attrs?.latex ?? '')}$$\n`
    case 'hardBreak': return '\n'
    case 'horizontalRule': return '\n---\n'
    case 'tableCell':
    case 'tableHeader': return `${(node.content ?? []).map(plainTextForNode).join('').trim()}\t`
    case 'tableRow': return `${(node.content ?? []).map(plainTextForNode).join('').trimEnd()}\n`
    default: {
      const body = (node.content ?? []).map(plainTextForNode).join('')
      return BLOCK_TYPES.has(node.type) || node.type === 'listItem' || node.type === 'taskItem'
        ? `${body.trimEnd()}\n`
        : body
    }
  }
}

export function noteDocumentToPlainText(document: NoteDocument): string {
  return plainTextForNode(document).replace(/\n{3,}/g, '\n\n').trim()
}

function escapeMarkdownText(text: string): string {
  return text.replace(/([\\`*_[\]<>#])/g, '\\$1')
}

function markdownForInline(node: NoteDocumentNode): string {
  if (node.type === 'hardBreak') return '  \n'
  if (node.type === 'inlineMath') return `$${String(node.attrs?.latex ?? '')}$`
  if (node.type !== 'text') return (node.content ?? []).map(markdownForInline).join('')

  let value = escapeMarkdownText(node.text ?? '')
  for (const mark of node.marks ?? []) {
    switch (mark.type) {
      case 'bold': value = `**${value}**`; break
      case 'italic': value = `*${value}*`; break
      case 'strike': value = `~~${value}~~`; break
      case 'code': {
        const fence = value.includes('`') ? '``' : '`'
        value = `${fence}${value}${fence}`
        break
      }
      case 'underline': value = `<u>${value}</u>`; break
      case 'superscript': value = `<sup>${value}</sup>`; break
      case 'subscript': value = `<sub>${value}</sub>`; break
      case 'link': {
        const href = String(mark.attrs?.href ?? '').replace(/[()\s]/g, (character) => encodeURIComponent(character))
        value = `[${value}](${href})`
        break
      }
      case 'highlight': value = `==${value}==`; break
    }
  }
  return value
}

type MarkdownTableAlignment = 'left' | 'center' | 'right'

type MarkdownTableCell = {
  value: string
  alignment?: MarkdownTableAlignment
}

function markdownTableAlignment(node: NoteDocumentNode): MarkdownTableAlignment | undefined {
  const cellAlignment = node.attrs?.align
  if (cellAlignment === 'left' || cellAlignment === 'center' || cellAlignment === 'right') return cellAlignment

  // TextAlign can also place alignment on the paragraph or heading inside a
  // cell. GFM represents alignment per column, so use the first compatible
  // block alignment when the cell itself does not provide one.
  const blockAlignment = node.content?.find((child) => {
    const value = child.attrs?.textAlign
    return value === 'left' || value === 'center' || value === 'right'
  })?.attrs?.textAlign
  return blockAlignment === 'left' || blockAlignment === 'center' || blockAlignment === 'right'
    ? blockAlignment
    : undefined
}

function markdownTableRowCells(row: NoteDocumentNode, depth: number): MarkdownTableCell[] {
  return (row.content ?? []).flatMap((cell) => {
    const value = markdownForBlock(cell, depth)
      .replace(/\|/g, '\\|')
      .replace(/\n+/g, ' ')
      .trim()
    const alignment = markdownTableAlignment(cell)
    const colspan = Number.isInteger(cell.attrs?.colspan)
      ? Math.max(1, Number(cell.attrs?.colspan))
      : 1
    return [
      { value, ...(alignment ? { alignment } : {}) },
      ...Array.from({ length: colspan - 1 }, () => ({ value: '', ...(alignment ? { alignment } : {}) })),
    ]
  })
}

function markdownTableDelimiter(alignment?: MarkdownTableAlignment): string {
  if (alignment === 'left') return ':---'
  if (alignment === 'center') return ':---:'
  if (alignment === 'right') return '---:'
  return '---'
}

function markdownForTable(node: NoteDocumentNode, depth: number): string {
  const rows = (node.content ?? []).map((row) => markdownTableRowCells(row, depth))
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
  const delimiter = `| ${alignments.map(markdownTableDelimiter).join(' | ')} |`

  // GFM always treats the first row as the header. TableKit supplies a header
  // row by default; inserting a delimiter here also keeps headerless tables
  // valid and loss-preserving in Markdown consumers.
  return [renderRow(paddedRows[0]), delimiter, ...paddedRows.slice(1).map(renderRow)].join('\n')
}

function markdownForBlock(node: NoteDocumentNode, depth = 0): string {
  const inline = () => (node.content ?? []).map(markdownForInline).join('')
  switch (node.type) {
    case 'doc': return (node.content ?? []).map((child) => markdownForBlock(child, depth)).join('\n\n')
    case 'paragraph': return inline()
    case 'heading': return `${'#'.repeat(Number(node.attrs?.level ?? 1))} ${inline()}`
    case 'horizontalRule': return '---'
    case 'blockMath': return `$$\n${String(node.attrs?.latex ?? '')}\n$$`
    case 'codeBlock': return `\`\`\`${String(node.attrs?.language ?? '')}\n${(node.content ?? []).map((child) => child.text ?? '').join('')}\n\`\`\``
    case 'blockquote': return (node.content ?? []).map((child) => markdownForBlock(child, depth)).join('\n').split('\n').map((line) => `> ${line}`).join('\n')
    case 'bulletList': return (node.content ?? []).map((child) => `${'  '.repeat(depth)}- ${markdownForListItem(child, depth + 1)}`).join('\n')
    case 'orderedList': {
      const start = Number(node.attrs?.start ?? 1)
      return (node.content ?? []).map((child, index) => `${'  '.repeat(depth)}${start + index}. ${markdownForListItem(child, depth + 1)}`).join('\n')
    }
    case 'taskList': return (node.content ?? []).map((child) => {
      const checked = child.attrs?.checked === true ? 'x' : ' '
      return `${'  '.repeat(depth)}- [${checked}] ${markdownForListItem(child, depth + 1)}`
    }).join('\n')
    case 'table': return markdownForTable(node, depth)
    case 'tableCell':
    case 'tableHeader': return (node.content ?? []).map((child) => markdownForBlock(child, depth)).join(' ')
    default: return (node.content ?? []).map((child) => markdownForBlock(child, depth)).join('\n')
  }
}

function markdownForListItem(node: NoteDocumentNode, depth: number): string {
  return (node.content ?? []).map((child, index) => {
    const value = markdownForBlock(child, depth)
    return index === 0 ? value : `\n${value}`
  }).join('')
}

export function noteDocumentToMarkdown(document: NoteDocument): string {
  return markdownForBlock(document).trim()
}

/**
 * Inline markdown, as document nodes.
 *
 * Only `$math$` was recognised, so a summary full of `` `html` ``, `` `head` ``
 * and `` `src` `` kept its backticks as literal characters — the note read
 * exactly like the raw markdown it was meant to replace.
 *
 * Code is matched before emphasis so a backticked `**` stays literal, and
 * emphasis deliberately covers `**bold**` but not `_italic_`: underscores are
 * far more likely to be `snake_case` identifiers than emphasis in the technical
 * text these notes carry.
 *
 * Both LaTeX spellings are accepted. Only `$…$` used to be, which was the
 * reason maths never rendered in ported meeting notes: of 53 summaries, 16 use
 * `\(…\)` and 5 use `\[…\]`, and not one uses `$$`. The model writes the
 * LaTeX-native delimiters, so a formula like `\(m=\frac{y_2-y_1}{x_2-x_1}\)`
 * reached the reader as its own source code.
 */
const INLINE_PATTERN = /(?<!\\)\$(?<math>[^\s$][^$\n]*?[^\s$]|[^\s$])(?<!\\)\$|\\\((?<paren>[^\n]+?)\\\)|\\\[(?<bracket>[^\n]+?)\\\]|`(?<code>[^`\n]+)`|\*\*(?<bold>[^*\n]+)\*\*/g

/**
 * Whether `$…$` really delimits maths, or two prices in a sentence.
 *
 * "we start with $5,900 at a rate of 7% … roughly $1" is not a formula, but the
 * pattern happily matched from the first dollar sign to the second and turned
 * four sentences of a transcript into one enormous KaTeX expression. TeX itself
 * forbids whitespace immediately inside the delimiters, which the regex now
 * enforces; this rejects the rest — prose is long, and it has sentences in it.
 *
 * Only applies to the `$` spelling. `\(…\)` and `\[…\]` are unambiguous, so
 * they are taken at face value.
 */
function looksLikeInlineMath(latex: string): boolean {
  if (latex.length > 200) return false
  if (/[.!?]\s/.test(latex)) return false
  // Real inline maths is compact; a dozen spaces means words.
  return (latex.match(/\s/g) ?? []).length <= 12
}

function inlineContentFromText(text: string): NoteDocumentNode[] | undefined {
  if (!text) return undefined
  const content: NoteDocumentNode[] = []
  let cursor = 0

  for (const match of text.matchAll(INLINE_PATTERN)) {
    const index = match.index ?? 0
    if (index > cursor) content.push({ type: 'text', text: text.slice(cursor, index) })

    const groups = match.groups ?? {}
    const latex = groups.math ?? groups.paren ?? groups.bracket
    if (latex !== undefined) {
      const acceptable = groups.math === undefined || looksLikeInlineMath(groups.math)
      if (acceptable && latex.trim() && latex.length <= MAX_NOTE_FORMULA_LENGTH) {
        content.push({ type: 'inlineMath', attrs: { latex } })
      } else {
        content.push({ type: 'text', text: match[0] })
      }
    } else if (groups.code !== undefined) {
      content.push({ type: 'text', text: groups.code, marks: [{ type: 'code' }] })
    } else if (groups.bold !== undefined) {
      content.push({ type: 'text', text: groups.bold, marks: [{ type: 'bold' }] })
    } else {
      content.push({ type: 'text', text: match[0] })
    }

    cursor = index + match[0].length
  }

  if (cursor < text.length) content.push({ type: 'text', text: text.slice(cursor) })
  return content.length ? content : undefined
}

/**
 * Loss-preserving bridge for existing/imported Markdown. The original source
 * remains in content_markdown; this parser supplies an immediately editable
 * Tiptap document and promotes common headings, code, and math blocks.
 */
/** `- item`, `* item`, `+ item` — the leading marker and the text after it. */
const BULLET_ITEM = /^\s*[-*+]\s+(.*)$/
/** `1. item`, `2) item` — the number, then the text. */
const ORDERED_ITEM = /^\s*(\d{1,6})[.)]\s+(.*)$/

export function markdownToNoteDocument(markdown: string): NoteDocument {
  const normalized = markdown.replace(/\r\n?/g, '\n')
  if (!normalized) return { type: 'doc', content: [{ type: 'paragraph' }] }

  const blocks: NoteDocumentNode[] = []
  const lines = normalized.split('\n')
  for (let index = 0; index < lines.length;) {
    const line = lines[index]
    if (line.startsWith('```')) {
      const language = line.slice(3).trim()
      const code: string[] = []
      index += 1
      while (index < lines.length && !lines[index].startsWith('```')) code.push(lines[index++])
      if (index < lines.length) index += 1
      const text = code.join('\n')
      blocks.push({ type: 'codeBlock', ...(language ? { attrs: { language } } : {}), ...(text ? { content: [{ type: 'text', text }] } : {}) })
      continue
    }
    // `\[ … \]` alone on a line is display maths, the LaTeX-native spelling of
    // a `$$` block. Inline occurrences are handled by INLINE_PATTERN instead.
    const displayMath = line.match(/^\s*\\\[\s*(.+?)\s*\\\]\s*$/)
    if (displayMath) {
      const value = displayMath[1]
      if (value.trim() && value.length <= MAX_NOTE_FORMULA_LENGTH) {
        blocks.push({ type: 'blockMath', attrs: { latex: value } })
      } else {
        blocks.push({ type: 'paragraph', content: [{ type: 'text', text: line.trim() }] })
      }
      index += 1
      continue
    }
    if (line.trim() === '\\[') {
      const latex: string[] = []
      index += 1
      while (index < lines.length && lines[index].trim() !== '\\]') latex.push(lines[index++])
      if (index < lines.length) index += 1
      const value = latex.join('\n')
      if (value.trim() && value.length <= MAX_NOTE_FORMULA_LENGTH) {
        blocks.push({ type: 'blockMath', attrs: { latex: value } })
      } else if (value) {
        blocks.push({ type: 'paragraph', content: [{ type: 'text', text: value }] })
      }
      continue
    }
    if (line.trim() === '$$') {
      const latex: string[] = []
      index += 1
      while (index < lines.length && lines[index].trim() !== '$$') latex.push(lines[index++])
      if (index < lines.length) index += 1
      const value = latex.join('\n')
      if (value.trim() && value.length <= MAX_NOTE_FORMULA_LENGTH) blocks.push({ type: 'blockMath', attrs: { latex: value } })
      else if (value) blocks.push({ type: 'paragraph', content: [{ type: 'text', text: `$$\n${value}\n$$` }] })
      continue
    }
    const heading = line.match(/^(#{1,6})\s+(.+)$/)
    if (heading) {
      blocks.push({ type: 'heading', attrs: { level: heading[1].length }, content: inlineContentFromText(heading[2]) })
      index += 1
      continue
    }
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      blocks.push({ type: 'horizontalRule' })
      index += 1
      continue
    }

    // Lists. Without this every "- item" fell through to the paragraph branch
    // below and a whole bulleted section collapsed into one run-on paragraph
    // joined by hard breaks — which is what every meeting summary looks like,
    // since the summary prompt emits bullets under each heading.
    const bullet = line.match(BULLET_ITEM)
    const ordered = line.match(ORDERED_ITEM)
    if (bullet || ordered) {
      const isOrdered = Boolean(ordered) && !bullet
      const pattern = isOrdered ? ORDERED_ITEM : BULLET_ITEM
      const items: NoteDocumentNode[] = []
      const start = isOrdered ? Number(ordered![1]) : 1

      while (index < lines.length) {
        const match = lines[index].match(pattern)
        if (!match) {
          // A blank line inside a list is a separator, not the end of it — but
          // only if a further item follows.
          if (!lines[index].trim() && lines[index + 1]?.match(pattern)) {
            index += 1
            continue
          }
          break
        }
        const text = match[match.length - 1]
        // A list item must start with a paragraph; the validator requires it.
        items.push({
          type: 'listItem',
          content: [{ type: 'paragraph', ...(text.trim() ? { content: inlineContentFromText(text) } : {}) }],
        })
        index += 1
      }

      if (items.length > 0) {
        blocks.push(isOrdered
          ? { type: 'orderedList', ...(start > 1 ? { attrs: { start } } : {}), content: items }
          : { type: 'bulletList', content: items })
        continue
      }
    }
    if (!line.trim()) {
      index += 1
      continue
    }

    const paragraphLines = [line]
    index += 1
    while (index < lines.length && lines[index].trim() && !lines[index].startsWith('```') && lines[index].trim() !== '$$' && !/^(#{1,6})\s+/.test(lines[index]) && !BULLET_ITEM.test(lines[index]) && !ORDERED_ITEM.test(lines[index])) {
      paragraphLines.push(lines[index++])
    }
    const content: NoteDocumentNode[] = []
    paragraphLines.forEach((paragraphLine, lineIndex) => {
      if (lineIndex > 0) content.push({ type: 'hardBreak' })
      content.push(...(inlineContentFromText(paragraphLine) ?? []))
    })
    blocks.push({ type: 'paragraph', ...(content.length ? { content } : {}) })
  }

  return normalizeNoteDocument({ type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] })
}
