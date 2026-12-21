import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// This command emits SELECTs or compares catalog metadata. It never repairs history.
const query = `SELECT jsonb_build_object(
  'migrations', (SELECT coalesce(jsonb_agg(version ORDER BY version), '[]'::jsonb) FROM supabase_migrations.schema_migrations),
  'relations', (SELECT coalesce(jsonb_agg(n.nspname || '.' || c.relname), '[]'::jsonb) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'),
  'types', (SELECT coalesce(jsonb_agg(n.nspname || '.' || t.typname), '[]'::jsonb) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public'),
  'functions', (SELECT coalesce(jsonb_agg(DISTINCT n.nspname || '.' || p.proname), '[]'::jsonb) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'),
  'policies', (SELECT coalesce(jsonb_agg(schemaname || '.' || tablename || ':' || policyname), '[]'::jsonb) FROM pg_policies WHERE schemaname='public'),
  'triggers', (SELECT coalesce(jsonb_agg(n.nspname || '.' || c.relname || ':' || t.tgname), '[]'::jsonb) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal)
) AS snapshot;`

if (process.argv.includes('--sql')) {
  process.stdout.write(query + '\n')
} else {
  const snapshotPath = process.argv[2]
  if (!snapshotPath) throw new Error('Usage: node scripts/audit-migration-history.mjs --sql | <snapshot.json>')
  const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'))
  const recorded = new Set(snapshot.migrations)
  const sets = Object.fromEntries(['relations','types','functions','policies','triggers'].map(key => [key,new Set(snapshot[key])]))
  const identifier = '(?:"[^"\\n]+"|[a-zA-Z_][\\w$]*)(?:\\.(?:"[^"\\n]+"|[a-zA-Z_][\\w$]*))?'
  const normalize = value => {
    const unquoted = value.replaceAll('"', '')
    return unquoted.includes('.') ? unquoted : `public.${unquoted}`
  }
  const files = readdirSync(resolve('supabase/migrations')).filter(name => /^\d+_.+\.sql$/.test(name)).sort()
  const rows = files.map(file => {
    const version = file.split('_')[0]
    const sql = readFileSync(resolve('supabase/migrations',file),'utf8').replace(/\/\*[\s\S]*?\*\//g,'').replace(/--[^\n]*/g,'')
    const footprints = []
    for (const [kind, pattern] of [
      ['relations', `CREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:TABLE|VIEW)\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${identifier})`],
      ['relations', `CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${identifier})`],
      ['types', `CREATE\\s+TYPE\\s+(${identifier})`],
      ['functions', `CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+(${identifier})`],
    ]) {
      for (const match of sql.matchAll(new RegExp(pattern,'gi'))) footprints.push({kind,name:normalize(match[1])})
    }
    for (const match of sql.matchAll(new RegExp(`CREATE\\s+POLICY\\s+("[^"\\n]+"|[\\w]+)\\s+ON\\s+(${identifier})`,'gi'))) {
      footprints.push({kind:'policies',name:`${normalize(match[2])}:${match[1].replaceAll('"','')}`})
    }
    const present = footprints.filter(object => sets[object.kind].has(object.name))
    const absent = footprints.filter(object => !sets[object.kind].has(object.name))
    return {file,version,recorded:recorded.has(version),present:present.length,absent:absent.map(object=>object.name)}
  })
  process.stdout.write(JSON.stringify({
    warning:'Object presence is an audit clue, not proof that a migration or its data backfills ran. Superseded objects may legitimately be absent. Do not mark migrations applied from this report alone.',
    counts:{local:rows.length,recorded:rows.filter(row=>row.recorded).length,unrecorded:rows.filter(row=>!row.recorded).length},
    migrations:rows,
  },null,2)+'\n')
}
