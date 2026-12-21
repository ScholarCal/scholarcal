# ScholarCal migration baseline adoption

Supabase project `eyeiwbznnhsdefhqjqow` reported `MIGRATIONS_FAILED`. The
2026-10-12 audit found 154 repository migrations but only five recorded
versions. The database already contained named objects from 100 of the 149
unrecorded files. A local PostgreSQL 17.6 schema-only rehearsal reproduced
policy collisions, a superseded function return type, and a malformed cron
migration. Replaying or blindly marking those versions applied is not a repair.

## Prepared change

Historical SQL is preserved in `supabase/migrations_archive`; regression tests
continue to check those source contracts. The active chain contains the five
version names already recorded in production and
`20261012083254_scholarcal_schema_baseline.sql`.

The five retained files are compatibility markers. On a fresh database they
wait for the complete baseline. They reject an existing application schema if
they are accidentally run without their ledger entries, preventing a wrong
project or broken ledger from being silently accepted.

For the current production project, only the baseline should be pending. It
compares the application schema with the reviewed fingerprint
`a386545fce732821a1347e90a6e88e8e`. A matching database takes a no-op path:
no application table, data, credential, policy, function, grant, or scheduler is
changed. The migration engine records the new baseline version. A mismatch
raises an error before any schema creation.

For a fresh database, the baseline restores 119 tables, 15 enum types, 111
application functions, 595 constraints, 181 non-constraint indexes, 161 RLS
policies, 35 triggers, grants, and Realtime membership. It also initializes 32
non-user feature policy reference rows. It includes no users, meetings, OAuth
tokens, billing-provider credentials, or production row data. Environment-specific
billing catalogs and scheduler credentials need normal environment provisioning.
Scheduler functions are restored but no scheduler is activated by the baseline.

The fingerprint checks schema definitions, privileges and owners, not customer
row contents. It uses deterministic `C` sorting and normalizes function source
line endings. The invitation-duration constraint retains its original
`BETWEEN 15 AND 480` expression so parse/deparse round trips preserve its exact
stored form. Other definitions and grants are compared without a name-only
approximation.

## Verification

- The application suite has 531 files and 3,755 tests.
- PostgreSQL regression tests cover the absent legacy events table and existing
  event import, repeated import, source preservation, and cron rename parsing
  and idempotency using no-network stubs.
- The schema-baseline CI job uses PostgreSQL 17 with pgvector. It replays the
  active chain into an empty database, checks the fingerprint on repeat,
  simulates adoption with the five production ledger versions and synthetic
  event/credential rows, and checks preservation of those rows and feature
  policies. It rejects both an unexpected column and a grant widening.
- Supabase-managed Auth is represented by test helpers in CI. Cron, Vault and
  network extensions are not exercised there. The production adoption path
  does not call those APIs or alter their configuration.
- The local native PostgreSQL rehearsal restored 118 application tables;
  vector memory and its two functions were excluded from that Windows runtime.
  CI supplies vector support and is the complete schema round-trip gate.

## Production approval and preflight

Follow the existing [calendar reliability deployment runbook](calendar-reliability-deployment.md)
for explicit production approval. The release action is merging the reviewed PR
and allowing its normal Supabase/Vercel integrations to run; it is not replaying
the archived files or bulk-repairing 149 ledger entries.

Before approval:

1. Confirm the intended project, the exact PR commit, and a restorable backup.
   Export the five current migration records privately for audit/rollback.
2. Run `supabase/schema-fingerprint.sql` read-only on the live project. It must
   match the reviewed fingerprint above. Review any difference rather than
   changing the expected hash to bypass it.
3. Confirm the ledger still contains exactly the five recorded versions:
   `20250716235346`, `20260917110000`, `20260917120000`, `20260917130000`, and
   `20260919160000`. A newly recorded version or schema change requires renewed
   review. With authenticated CLI access, inspect `migration list` and a linked
   `db push --dry-run`; never use `db reset --linked` on production.
4. Require the full application suite, both SQL regressions, the fresh baseline
   and drift tests, and the Vercel preview to pass on the exact PR commit.
5. Approve the production release, then merge that exact head. Observe the
   actual main-branch Supabase and Vercel checks and verify that the five old
   ledger records remain and the baseline version is added. Verify row counts
   and credential presence without printing token values.

If a schema mismatch occurs, the baseline refuses to proceed. Capture the
fingerprint/section differences and audit the new schema before retrying.
For rollback, revert the application/repository release. The baseline adoption
path changed no application schema or data. If migration history also needs
restoring, review the private ledger backup and remove only the added baseline
entry after confirming no later migrations depend on it; do not delete old
records or replay archived SQL automatically.

## Read-only history audit

`node scripts/audit-migration-history.mjs --sql` prints a catalog SELECT.
Save its returned `snapshot` object in ignored
`supabase/.temp/migration-catalog.json`, then run:

```powershell
node scripts/audit-migration-history.mjs supabase/.temp/migration-catalog.json
```

Object presence is diagnostic evidence, not proof of data backfills. The script
never changes history. The original audit's 154/5/149 counts describe the
pre-baseline repository layout; the active chain now contains six files.

See the official [migration repair documentation](https://supabase.com/docs/reference/cli/supabase-migration-repair).

## Google meeting findings

All four active Google connections have saved refresh credentials. Recent
Google syncs succeed, and no failed sync runs were found in the inspected
seven-day window. The inspected 24-hour Supabase logs did not establish the
specific reported invitation error; the Google HTTP call runs in a Vercel
route. The Vercel connector currently lacks access to the project team (403).
The credential-recovery changes are verified by regression tests; no live
meeting was sent during this work. Ordinary access expiry retries automatically;
Google-revoked refresh grants still require renewed consent.

## Release validation

Commit `78cad87` passed all application tests, both legacy SQL regressions,
and the PostgreSQL 17 schema-baseline rehearsal in GitHub Actions. The local
production build also passed with the project's public Supabase configuration.
Its Vercel preview failed before building: GitHub's secondary rate limit blocked
the Git provider fetch (403), as confirmed by the deployment notification.
A fresh preview is required before release; this is separate from the Vercel
connector's team authorization error.
