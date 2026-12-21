import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import ts from 'typescript'
import { plans, publicPages } from '../lib/marketing/product'
export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const read = (p: string) => readFileSync(p, 'utf8')
function visible(path: string) {
  const doc = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const parts: string[] = []
  function visit(n: ts.Node) {
    if (ts.isVariableDeclaration(n) && n.name.getText() === 'COMING_SOON') return
    if (ts.isJsxText(n)) parts.push(n.text)
    if (ts.isStringLiteral(n)) {
      const p = n.parent
      if (
        ((ts.isJsxAttribute(p) || ts.isPropertyAssignment(p)) &&
          /^(title|body|description|subtitle|heading|summary|question|answer|label|text)$/.test(
            p.name.getText(),
          )) ||
        (ts.isArrayLiteralExpression(p) &&
          ts.isPropertyAssignment(p.parent) &&
          p.parent.name.getText() === 'changes')
      )
        parts.push(n.text)
    }
    n.forEachChild(visit)
  }
  visit(doc)
  return parts.join(' ')
}
export function corpus() {
  const rows: {
    source_id: string
    chunk_index: number
    metadata: { title: string }
    content: string
    content_hash: string
  }[] = []
  for (const source_id of publicPages) {
    const file = 'app/(marketing)' + (source_id === '/' ? '' : source_id) + '/page.tsx'
    let body = ''
    if (source_id === '/pricing') body = plans()
    else if (source_id === '/skill.md')
      body = read('skills/scholarcal/SKILL.md')
        .split('\n')
        .filter((s) => !/[{}$]|https?:|Bearer|key_|token|secret|localhost/i.test(s))
        .join(' ')
    else if (source_id === '/openapi.yaml')
      body = read('docs/api/scholarcal-openapi.yaml')
        .split('\n')
        .filter((s) => /^\s+summary: /.test(s))
        .join(' ')
    else if (existsSync(file)) body = visible(file)
    if (source_id === '/docs/agent-skills') {
      body +=
        ' ' +
        read('docs/spec/agent-planning-integrations.md')
          .split('\n')
          .filter((s) => s.startsWith('| ' + String.fromCharCode(96) + 'MCP-001'))
          .map((s) => s.split('|')[2])
          .join(' ')
    }
    const text = body.replace(/\s+/g, ' ').trim()
    if (!text) continue
    const title = 'ScholarCal ' + (source_id === '/' ? 'overview' : source_id.slice(1))
    let index = 0
    for (const part of text.match(/.{1,900}(?:\s|$)/g) ?? []) {
      const content = title + '\n' + part.trim()
      if (/process\.env|SERVICE_ROLE|PRIVATE KEY|sk-[\w-]{16,}/i.test(content))
        throw Error('Review public source ' + source_id)
      rows.push({
        source_id,
        chunk_index: index++,
        content,
        metadata: { title },
        content_hash: digest(content),
      })
    }
  }
  return rows
}
