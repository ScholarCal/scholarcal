/**
 * Shows what the Ask ScholarCal reply normalizer (AST-012) does to a raw model
 * reply. No model call, no network, no database: it runs the same steps the
 * assistant route runs.
 * The result includes `intentCheck`: the intent checked against its schema like
 * a form, with the fields that were put into the right format (`fieldRepairs`)
 * and the fields that are still wrong (`problems`).
 *
 * Usage (from the repo root):
 *
 *   npx tsx scripts/normalizeAssistantReply.ts <file-with-the-raw-reply>
 *   pbpaste | npx tsx scripts/normalizeAssistantReply.ts
 *   npx tsx scripts/normalizeAssistantReply.ts --fixtures
 *
 * `--fixtures` runs every saved reply in
 * lib/assistant/replyNormalizer/fixtures/brokenReplies.json and exits 1 if any
 * result differs from the saved expectation.
 */

import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import path from 'node:path'
import type { NormalizedModelReply } from '../lib/assistant/replyNormalizer/replyNormalizer'
import { createScheduleReplyNormalizer } from '../lib/assistant/replyNormalizer/scheduleReplyNormalizer'

type SavedReply = { name: string; raw: string; expect: NormalizedModelReply }

const FIXTURES = path.join(__dirname, '..', 'lib', 'assistant', 'replyNormalizer', 'fixtures', 'brokenReplies.json')

function runFixtures(): number {
  const normalizer = createScheduleReplyNormalizer()
  const saved = JSON.parse(readFileSync(FIXTURES, 'utf8')) as SavedReply[]
  let failed = 0
  for (const reply of saved) {
    const actual = normalizer.normalize(reply.raw)
    const ok = isDeepStrictEqual(actual, reply.expect)
    if (!ok) failed += 1
    console.log(`${ok ? 'ok  ' : 'FAIL'}  ${reply.name}${actual.repairs.length ? `  [${actual.repairs.join(', ')}]` : ''}`)
    if (!ok) console.log(JSON.stringify({ expected: reply.expect, actual }, null, 2))
  }
  console.log(`\n${saved.length - failed} of ${saved.length} saved replies normalize as expected.`)
  return failed === 0 ? 0 : 1
}

function runOne(raw: string): number {
  console.log(JSON.stringify(createScheduleReplyNormalizer().normalize(raw), null, 2))
  return 0
}

const arg = process.argv[2]
if (arg === '--fixtures') {
  process.exit(runFixtures())
} else {
  // File descriptor 0 is standard input, for piped text.
  process.exit(runOne(readFileSync(arg ?? 0, 'utf8')))
}
