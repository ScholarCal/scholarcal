import { describe, expect, it } from 'vitest'
import { createNoteSchema, patchNoteSchema } from './schema'

describe('notes API schemas', () => {
  it('allows an empty draft and applies canonical defaults', () => {
    const parsed = createNoteSchema.parse({})
    expect(parsed).toMatchObject({
      title: 'Untitled',
      schema_version: 1,
      tags: [],
      source_provider: 'scholarcal',
      source_metadata: {},
      is_pinned: false,
    })
    expect(parsed.content_json).toBeUndefined()
  })

  it('deduplicates normalized tags', () => {
    const parsed = createNoteSchema.parse({ tags: [' calculus ', 'calculus', 'exam'] })
    expect(parsed.tags).toEqual(['calculus', 'exam'])
  })

  it('requires an optimistic version and an actual field for PATCH', () => {
    expect(patchNoteSchema.safeParse({ title: 'Updated' }).success).toBe(false)
    expect(patchNoteSchema.safeParse({ expected_version: 2 }).success).toBe(false)
    expect(patchNoteSchema.safeParse({ expected_version: 2, title: 'Updated' }).success).toBe(true)
  })

  it('rejects HTML nodes and unsafe links before persistence', () => {
    const parsed = patchNoteSchema.safeParse({
      expected_version: 1,
      content_json: {
        type: 'doc',
        content: [{
          type: 'paragraph',
          content: [{ type: 'text', text: 'click', marks: [{ type: 'link', attrs: { href: 'data:text/html,<script>alert(1)</script>' } }] }],
        }],
      },
    })
    expect(parsed.success).toBe(false)
  })
})
