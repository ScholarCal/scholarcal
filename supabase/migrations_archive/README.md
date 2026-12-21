# Historical migration sources

These 154 SQL files preserve ScholarCal's historical changes and the source
contracts used by regression tests. Supabase does not execute this directory.

The live database's history contained only five recorded versions, although
most historical schema effects already existed. Replaying all the unrecorded
files would collide with existing policies, types, and newer function return
types, and could repeat data transformations or scheduler activation.

The active `supabase/migrations` directory now retains those five recorded
version names and a canonical schema baseline. The retained historical version
files are compatibility markers for fresh databases; they reject an existing
application schema if somebody tries to run them as unrecorded migrations.
The baseline initializes a fresh schema or verifies an exact reviewed schema
match before taking a no-op path on an existing database.

Add future migrations to `supabase/migrations`, after the baseline version.
Do not copy archived files back into the active chain or mark all archived
versions applied in production. See
[the reconciliation runbook](../../docs/runbooks/supabase-migration-history-reconciliation.md).
