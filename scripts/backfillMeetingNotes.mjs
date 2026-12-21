/**
 * Give every already-summarized meeting the note it should have had.
 *
 * Meetings recorded before summaries were written into notes have their text
 * sitting in `meeting_summaries.summary_markdown`, rendered as literal
 * characters — headings as `##`, formulas as `$$`. This moves that existing
 * text into a real note document. It calls no model and regenerates nothing:
 * the summary you already paid for is the summary you get.
 *
 * It also fixes the thing that makes the list unreadable. 51 of 53 meetings are
 * titled "Meeting 8/31/2026, 11:05:06 AM" while the summary already carries a
 * real headline — "Static websites can appear dynamic through polling, caching,
 * and client-side JavaScript". The headline becomes the note's title, and
 * optionally the meeting's too.
 *
 * Usage:
 * Run through tsx, which resolves the `@/` alias and TypeScript sources:
 *
 *   npx tsx scripts/backfillMeetingNotes.mjs --dry-run
 *   npx tsx scripts/backfillMeetingNotes.mjs
 *   npx tsx scripts/backfillMeetingNotes.mjs --retitle-meetings
 *   npx tsx scripts/backfillMeetingNotes.mjs --user <uuid>
 *   npx tsx scripts/backfillMeetingNotes.mjs --refresh
 *
 * `--refresh` re-converts notes this script created, for when the markdown
 * converter improves — it gained list parsing after the first run, so ported
 * summaries had their bullets flattened into one paragraph. It only touches
 * notes still at version 1, i.e. ones nobody has edited since they were
 * created; anything you have opened and changed is left alone.
 *
 * Safe to re-run: a meeting that already owns a note is skipped, so an
 * interrupted run resumes rather than duplicating.
 *
 * Requires the note-quota exemption for meeting-linked notes
 * (supabase/migrations/20260902120000_exempt_meeting_notes_from_note_quota.sql).
 * Without it the trigger charges a `notes_created` unit per note and aborts the
 * run partway through the week's allowance; the script checks and refuses.
 */

import { readFileSync } from 'node:fs'
import pg from 'pg'
import { noteDocumentToPlainText, normalizeNoteDocument } from '@/lib/notes/document'
import { buildMeetingNoteTitle, meetingArtifactBlocks } from '@/lib/meetings/meetingNoteDocument'

const args = process.argv.slice(2)
const DRY_RUN = args.includes('--dry-run')
const REFRESH = args.includes('--refresh')
const RETITLE_MEETINGS = args.includes('--retitle-meetings')
const USER_FILTER = args[args.indexOf('--user') + 1] && args.includes('--user')
  ? args[args.indexOf('--user') + 1]
  : null

/**
 * Whether rewriting a note to `next` would drop anything it currently holds.
 *
 * Compared line by line and loosely — whitespace and case carry no meaning
 * here, and a heading we are deliberately removing ("AI summary") is expected
 * to disappear. Anything else the note contains that the new text does not is
 * the user's own writing, so the note is left alone.
 *
 * This is what makes it safe to refresh a note past version 1. Something has
 * saved those, but that may be nothing more than the editor normalising on
 * open, and refusing to touch them would strand a note showing stale content.
 */
function nothingWouldBeLost(currentText, next) {
  // Words only. Markup differs on purpose between the two — `\(x\)` becomes
  // `$x$`, headings are removed — and comparing the characters would report
  // every one of our own improvements as lost user content.
  const words = (value) => (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const REMOVED_BY_DESIGN = new Set(['ai summary'])
  const haystack = words(next)

  return (currentText ?? '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 2)
    .every((line) => {
      const needle = words(line)
      return !needle || REMOVED_BY_DESIGN.has(needle) || haystack.includes(needle)
    })
}

function connectionString() {
  const fromEnv = process.env.DATABASE_URL
  if (fromEnv) return fromEnv
  const env = readFileSync('.env.local', 'utf8')
  const pooler = env.match(/^POOLER_CONNECTION_STRING=(.+)$/m)?.[1]?.trim()
  const direct = env.match(/^DATABASE_URL=(.+)$/m)?.[1]?.trim()
  // The direct db.<ref>.supabase.co host no longer resolves; the pooler is the
  // only way in.
  return pooler || direct
}

/**
 * Everything the meetings surface shows, composed the same way at runtime.
 *
 * Normalized before it is stored: this writes to `notes` directly rather than
 * through the service layer, so nothing else would validate the document
 * against the canonical schema. An invalid one would insert cleanly and then
 * fail the first time the editor tried to open it.
 */
function documentFor(row) {
  return normalizeNoteDocument({
    type: 'doc',
    content: meetingArtifactBlocks({
      summaryMarkdown: row.summary_markdown,
      decisions: row.decisions ?? [],
      risks: row.risks ?? [],
      recommendations: row.recommendations ?? [],
      actionItems: row.action_items ?? [],
    }),
  })
}

function titleFor(row) {
  return buildMeetingNoteTitle({
    meetingTitle: row.meeting_title,
    headline: row.headline,
    startedAt: row.started_at,
  })
}

/**
 * Whether the summary gave us a better name than the date-stamped placeholder.
 *
 * `buildMeetingNoteTitle` already decides this — it returns the headline when
 * there is a usable one and a date otherwise — so ask it, rather than
 * re-implementing the rule and letting the two drift.
 */
function hasBetterTitleThanDate(row) {
  const chosen = titleFor(row)
  const dateOnly = buildMeetingNoteTitle({ startedAt: row.started_at })
  return chosen !== dateOnly
}

const client = new pg.Client({ connectionString: connectionString(), ssl: { rejectUnauthorized: false } })
await client.connect()

try {
  const { rows: [guard] } = await client.query(`
    select position('NEW.meeting_id IS NOT NULL' in pg_get_functiondef(p.oid)) > 0 as exempt
    from pg_proc p where p.proname = 'reserve_note_creation_usage' limit 1
  `)
  if (!guard?.exempt) {
    console.error(
      'Refusing to run: the note-quota trigger still charges a notes_created unit for\n' +
      'meeting-linked notes. Apply\n' +
      '  supabase/migrations/20260902120000_exempt_meeting_notes_from_note_quota.sql\n' +
      'first, or this will consume the week\'s note allowance and abort partway.',
    )
    process.exit(1)
  }

  if (REFRESH) {
    const { rows: stale } = await client.query(
      `
      select n.id,
             n.title,
             n.version,
             n.plain_text,
             m.id as meeting_id,
             m.title as meeting_title,
             m.started_at,
           s.headline,
           s.summary_markdown,
           s.decisions,
           s.risks,
           (select coalesce(jsonb_agg(jsonb_build_object('text', x.text) order by x.rank, x.created_at), '[]'::jsonb)
              from meeting_recommendations x where x.meeting_id = m.id and x.user_id = m.user_id) as recommendations,
           (select coalesce(jsonb_agg(jsonb_build_object(
                     'task', x.task, 'owner_name', x.owner_name, 'due_at', x.due_at
                   ) order by x.created_at), '[]'::jsonb)
              from meeting_action_items x where x.meeting_id = m.id and x.user_id = m.user_id) as action_items
      from notes n
      join meeting_sessions m on m.id = n.meeting_id and m.user_id = n.user_id
      join meeting_summaries s on s.meeting_id = n.meeting_id and s.user_id = n.user_id
      where n.meeting_id is not null
        and n.deleted_at is null
        and n.source_metadata->>'backfilled_from' = 'meeting_summary'
        ${USER_FILTER ? 'and n.user_id = $1' : ''}
      `,
      USER_FILTER ? [USER_FILTER] : [],
    )

    console.log(`${stale.length} ported note(s) to consider.`)
    let refreshed = 0
    const skipped = []

    for (const note of stale) {
      const document = documentFor(note)
      const title = titleFor(note)
      const nextText = noteDocumentToPlainText(document)

      // A note at version 1 has never been written to since the backfill created
      // it. Past that something has saved it, which may be nothing more than the
      // editor normalising on open — so rewrite only when every line already in
      // the note survives into the new one, and nothing a person wrote is lost.
      if (note.version !== 1 && !nothingWouldBeLost(note.plain_text, nextText)) {
        skipped.push(note.title)
        continue
      }

      if (DRY_RUN) {
        const kinds = (document.content ?? []).map((node) => node.type)
        console.log(`  would refresh: "${title}" -> ${[...new Set(kinds)].join(', ')}`)
        refreshed += 1
        continue
      }

      await client.query(
        // The version is carried forward rather than bumped: this corrects how
        // the same content was stored, it is not a new revision of the note.
        `update notes
            set title = $1, content_json = $2::jsonb, plain_text = $3, updated_at = now()
          where id = $4`,
        [title, JSON.stringify(document), nextText, note.id],
      )
      refreshed += 1
    }

    console.log(`\n${DRY_RUN ? '[dry run] ' : ''}${refreshed} note(s) ${DRY_RUN ? 'would be ' : ''}re-converted.`)
    if (skipped.length > 0) {
      console.log(`${skipped.length} left alone because they contain writing of their own:`)
      for (const title of skipped) console.log(`  - ${title}`)
    }
    process.exit(0)
  }

  const { rows: candidates } = await client.query(
    `
    select m.id            as meeting_id,
           m.user_id,
           m.title         as meeting_title,
           m.started_at,
           m.metadata->>'course_name' as course_name,
           s.headline,
           s.summary_markdown,
           s.decisions,
           s.risks,
           (select coalesce(jsonb_agg(jsonb_build_object('text', x.text) order by x.rank, x.created_at), '[]'::jsonb)
              from meeting_recommendations x where x.meeting_id = m.id and x.user_id = m.user_id) as recommendations,
           (select coalesce(jsonb_agg(jsonb_build_object(
                     'task', x.task, 'owner_name', x.owner_name, 'due_at', x.due_at
                   ) order by x.created_at), '[]'::jsonb)
              from meeting_action_items x where x.meeting_id = m.id and x.user_id = m.user_id) as action_items
    from meeting_sessions m
    join meeting_summaries s on s.meeting_id = m.id
    left join notes n on n.meeting_id = m.id and n.deleted_at is null
    where s.summary_markdown is not null
      and length(btrim(s.summary_markdown)) > 0
      and n.id is null
      ${USER_FILTER ? 'and m.user_id = $1' : ''}
    order by m.started_at asc
    `,
    USER_FILTER ? [USER_FILTER] : [],
  )

  console.log(`${candidates.length} meeting(s) with a summary and no note.`)
  if (candidates.length === 0) process.exit(0)

  let created = 0
  let retitled = 0
  const failures = []

  for (const row of candidates) {
    const title = titleFor(row)

    let document
    try {
      document = documentFor(row)
    } catch (error) {
      failures.push({ meetingId: row.meeting_id, reason: `document: ${error.message}` })
      continue
    }
    const plainText = noteDocumentToPlainText(document)

    if (DRY_RUN) {
      console.log(`  would create: "${title}"  (${plainText.length} chars)`)
      created += 1
      if (RETITLE_MEETINGS && hasBetterTitleThanDate(row)) retitled += 1
      continue
    }

    try {
      // One transaction per meeting: a single bad summary must not roll back
      // the notes already created for the others.
      await client.query('begin')
      await client.query(
        `
        insert into notes (
          user_id, title, content_json, content_markdown, plain_text,
          schema_version, version, meeting_id, course_name, tags,
          source_provider, source_metadata, occurred_at
        ) values ($1,$2,$3::jsonb,$4,$5,1,1,$6,$7,$8,'scholarcal',$9::jsonb,$10)
        `,
        [
          row.user_id,
          title,
          JSON.stringify(document),
          row.summary_markdown,
          plainText,
          row.meeting_id,
          row.course_name,
          ['meeting'],
          JSON.stringify({ content_origin: 'user_authored', backfilled_from: 'meeting_summary' }),
          row.started_at,
        ],
      )

      if (RETITLE_MEETINGS && hasBetterTitleThanDate(row)) {
        // The original is kept so this is undoable:
        //   update meeting_sessions set title = metadata->>'original_title'
        //   where metadata ? 'original_title';
        await client.query(
          `update meeting_sessions
             set title = $1,
                 metadata = coalesce(metadata, '{}'::jsonb)
                   || jsonb_build_object('original_title', $4::text)
           where id = $2 and user_id = $3`,
          [titleFor(row), row.meeting_id, row.user_id, row.meeting_title],
        )
        retitled += 1
      }

      await client.query('commit')
      created += 1
      console.log(`  ✓ ${title}`)
    } catch (error) {
      await client.query('rollback').catch(() => {})
      failures.push({ meetingId: row.meeting_id, reason: error.message })
      console.error(`  ✗ ${row.meeting_id}: ${error.message}`)
    }
  }

  console.log(
    `\n${DRY_RUN ? '[dry run] ' : ''}${created} note(s) ${DRY_RUN ? 'would be ' : ''}created` +
    (RETITLE_MEETINGS ? `, ${retitled} meeting title(s) ${DRY_RUN ? 'would be ' : ''}rewritten` : '') +
    (failures.length ? `, ${failures.length} failed` : '.'),
  )
  if (failures.length) {
    console.error('\nFailures:')
    for (const failure of failures) console.error(`  ${failure.meetingId}: ${failure.reason}`)
    process.exitCode = 1
  }
} finally {
  await client.end()
}
