// Ad-hoc SQL runner against the Supabase Postgres (reads DATABASE_URL from env
// or .env.local). SQL comes from stdin. Read-only unless you pass a mutating
// statement. Never commit .env.local — this only reads the URL from it.
//
//   echo "select 1" | node scripts/db.mjs
import { readFileSync } from 'node:fs'
import pg from 'pg'

let url = process.env.DATABASE_URL
if (!url) {
  try {
    const env = readFileSync('.env.local', 'utf8')
    url = env.match(/^DATABASE_URL=(.+)$/m)?.[1]?.trim()
  } catch {}
}
if (!url) {
  console.error('No DATABASE_URL in env or .env.local')
  process.exit(1)
}

const sql = readFileSync(0, 'utf8')
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
await client.connect()
try {
  const res = await client.query(sql)
  if (Array.isArray(res)) {
    for (const r of res) console.log(`-- ${r.command} ${r.rowCount ?? ''}`, r.rows?.length ? '\n' + JSON.stringify(r.rows, null, 2) : '')
  } else {
    console.log(`${res.command} rows=${res.rowCount}`)
    if (res.rows?.length) console.log(JSON.stringify(res.rows, null, 2))
  }
} finally {
  await client.end()
}
