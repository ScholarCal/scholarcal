# Google-First Integration Implementation + Test Plan (SmartCalendar)

_Last updated: 2026-03-24_

## Nightly TDD Wrap-up (2026-03-26, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror + reconciliation integration surfaces

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **PASS**: 6 test files, 179 tests passed.
- **Runtime**: 561ms total (Vitest duration output).
- **Regression status**: `TC-UE-SHARED-01` remains green (`source=local total=1 by_provider={"local":1}` in test stdout).
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright.config.*` absent, `tests/e2e` absent, `@playwright/test` dependency missing), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (exact stderr markers)
Expected-path stderr markers still observed:
- `[unified/events] negotiation injection failed: TypeError: supabase.from(...).select(...).eq(...).single is not a function`
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

### Next-day priority order (updated)
1. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review) and wire into nightly execution.
2. Add machine-readable nightly artifact output (pass/fail, runtime, stderr marker classification) and promote targeted suite to required pre-merge CI.
3. Expand integration assertions around unified events visibility permutations (personal toggle + shared/private ownership matrix) while `TC-UE-SHARED-01` remains green.
4. Extend Google mirror/reconciliation parity tests for update/cancel edge paths and `event_links` idempotent reuse.
5. Triage and resolve Vite CJS Node API deprecation warning to keep nightly logs high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with smoke path: connect stub → unified sync trigger → unified events visible.
- **12–24h:** Add e2e assertions for confirm→mirror creation/linking and needs_review surfacing from conflict fixture.
- **24–36h:** Add nightly artifact emission + expected-error marker classification; wire targeted integration suite as required CI check.
- **36–48h:** Expand integration/e2e coverage for shared visibility matrix + mirror update/cancel reconciliation parity; open follow-up for Vite CJS warning migration.

## Nightly TDD Wrap-up (2026-03-25, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror + reconciliation integration surfaces

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **PASS**: 6 test files, 177 tests passed.
- **Runtime**: 504ms total (Vitest duration output).
- **Regression status**: `TC-UE-SHARED-01` now passes (`source=local total=1 by_provider={"local":1}` in test stdout).
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright.config.*` and `tests/e2e` absent; `@playwright/test` dependency not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (exact stderr markers)
Expected-path stderr markers still observed:
- `[unified/events] negotiation injection failed: TypeError: supabase.from(...).select(...).eq(...).single is not a function`
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

### Next-day priority order (updated)
1. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review) and wire into nightly execution.
2. Add machine-readable nightly artifact output (pass/fail, runtime, stderr marker classification) and promote targeted suite to required pre-merge CI.
3. Expand integration assertions around unified events visibility permutations (personal toggle + shared/private ownership matrix) now that `TC-UE-SHARED-01` is green.
4. Extend Google mirror/reconciliation parity tests for update/cancel edge paths and `event_links` idempotent reuse.
5. Triage and resolve Vite CJS Node API deprecation warning to keep nightly logs high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with smoke path: connect stub → unified sync trigger → unified events visible.
- **12–24h:** Add e2e assertions for confirm→mirror creation/linking and needs_review surfacing from conflict fixture.
- **24–36h:** Add nightly artifact emission + expected-error marker classification; wire targeted integration suite as required CI check.
- **36–48h:** Expand integration/e2e coverage for shared visibility matrix + mirror update/cancel reconciliation parity; open follow-up for Vite CJS warning migration.

## Nightly TDD Wrap-up (2026-03-24, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror + reconciliation integration surfaces

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **FAIL**: 1 test file failed, 1 test failed, 171 tests passed (172 total).
- **Runtime**: 575ms total (Vitest duration output).
- **Primary regression**: `TC-UE-SHARED-01` in `app/api/unified/events/route.integration.test.ts` still returns 2 events instead of expected 1.
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright.config.*` and `tests/e2e` absent), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (exact stderr markers)
Expected-path stderr markers still observed:
- `[unified/events] negotiation injection failed: TypeError: supabase.from(...).select(...).eq(...).single is not a function`
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Blocking assertion failure:
- `FAIL  app/api/unified/events/route.integration.test.ts > GET /api/unified/events > TC-UE-SHARED-01: filters local events by personal toggle and shared calendar visibility`
- `AssertionError: expected [ Array(2) ] to have a length of 1 but got 2`
- Location: `app/api/unified/events/route.integration.test.ts:491:25`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

### Next-day priority order (updated)
1. Fix `TC-UE-SHARED-01` regression in unified events local/shared visibility filtering (`app/api/unified/events/route.ts`) and re-run targeted suite to green.
2. Add focused integration coverage for personal toggle × shared-calendar visibility permutations (owner/shared/private + hidden/visible combinations).
3. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review), and wire it into nightly execution.
4. Promote the Vitest targeted integration command to required pre-merge CI with machine-readable artifact output and expected-error marker classification.
5. Triage and resolve the Vite CJS deprecation warning path so nightly output stays high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Patch shared-visibility filtering for `TC-UE-SHARED-01` and validate with file-scoped rerun + full targeted nightly suite.
- **12–24h:** Add regression tests for shared/personal visibility matrix and codify precedence rules in unified events contract notes.
- **24–36h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with smoke flow: connect stub → unified sync trigger → unified events visible.
- **36–48h:** Expand e2e with mirror + needs_review assertions and wire nightly artifact generation + CI gating for targeted integration suite.


## Nightly TDD Wrap-up (2026-03-23, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror + reconciliation integration surfaces

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **FAIL**: 1 test file failed, 1 test failed, 171 tests passed (172 total).
- **Runtime**: 594ms total (Vitest duration output).
- **Primary regression**: `TC-UE-SHARED-01` in `app/api/unified/events/route.integration.test.ts` still returns 2 events instead of expected 1.
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright.config.ts` and `@playwright/test` dependency not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (exact stderr markers)
Expected-path stderr markers still observed:
- `[unified/events] negotiation injection failed: TypeError: supabase.from(...).select(...).eq(...).single is not a function`
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Blocking assertion failure:
- `FAIL  app/api/unified/events/route.integration.test.ts > GET /api/unified/events > TC-UE-SHARED-01: filters local events by personal toggle and shared calendar visibility`
- `AssertionError: expected [ Array(2) ] to have a length of 1 but got 2`
- Location: `app/api/unified/events/route.integration.test.ts:491:25`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

### Next-day priority order (updated)
1. Fix `TC-UE-SHARED-01` regression in unified events local/shared visibility filtering (`app/api/unified/events/route.ts`) and re-run targeted suite to green.
2. Add focused integration coverage for personal toggle × shared-calendar visibility permutations (owner/shared/private + hidden/visible combinations).
3. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review), and wire it into nightly execution.
4. Promote the Vitest targeted integration command to required pre-merge CI with machine-readable artifact output and expected-error marker classification.
5. Triage and resolve the Vite CJS deprecation warning path so nightly output stays high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Patch shared-visibility filtering for `TC-UE-SHARED-01` and validate with file-scoped rerun + full targeted nightly suite.
- **12–24h:** Add regression tests for shared/personal visibility matrix and codify precedence rules in unified events contract notes.
- **24–36h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with smoke flow: connect stub → unified sync trigger → unified events visible.
- **36–48h:** Expand e2e with mirror + needs_review assertions and wire nightly artifact generation + CI gating for targeted integration suite.

## Nightly TDD Wrap-up (2026-03-22, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror + reconciliation integration surfaces

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **FAIL**: 1 test file failed, 1 test failed, 171 tests passed (172 total).
- **Runtime**: 960ms total (Vitest duration output).
- **Primary regression**: `TC-UE-SHARED-01` in `app/api/unified/events/route.integration.test.ts` still returns 2 events instead of expected 1.
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright.config.ts` and `@playwright/test` dependency not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (exact stderr markers)
Expected-path stderr markers still observed:
- `[unified/events] negotiation injection failed: TypeError: supabase.from(...).select(...).eq(...).single is not a function`
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Blocking assertion failure:
- `FAIL  app/api/unified/events/route.integration.test.ts > GET /api/unified/events > TC-UE-SHARED-01: filters local events by personal toggle and shared calendar visibility`
- `AssertionError: expected [ Array(2) ] to have a length of 1 but got 2`
- Location: `app/api/unified/events/route.integration.test.ts:491:25`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

### Next-day priority order (updated)
1. Fix `TC-UE-SHARED-01` regression in unified events local/shared visibility filtering (`app/api/unified/events/route.ts`) and re-run targeted suite to green.
2. Add focused integration coverage for personal toggle × shared-calendar visibility permutations (owner/shared/private + hidden/visible combinations).
3. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review), and wire it into nightly execution.
4. Promote the Vitest targeted integration command to required pre-merge CI with machine-readable artifact output and expected-error marker classification.
5. Triage and resolve the Vite CJS deprecation warning path so nightly output stays high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Patch shared-visibility filtering for `TC-UE-SHARED-01` and validate with file-scoped rerun + full targeted nightly suite.
- **12–24h:** Add regression tests for shared/personal visibility matrix and codify precedence rules in unified events contract notes.
- **24–36h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with smoke flow: connect stub → unified sync trigger → unified events visible.
- **36–48h:** Expand e2e with mirror + needs_review assertions and wire nightly artifact generation + CI gating for targeted integration suite.

## Nightly TDD Wrap-up (2026-03-21, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror + reconciliation integration surfaces

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **FAIL**: 1 test file failed, 1 test failed, 169 tests passed (170 total).
- **Runtime**: 613ms total (Vitest duration output).
- **Primary regression**: `TC-UE-SHARED-01` in `app/api/unified/events/route.integration.test.ts` still returns 2 events instead of expected 1.
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright.config.ts` and `@playwright/test` dependency not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (exact stderr markers)
Expected-path stderr markers still observed:
- `[unified/events] negotiation injection failed: TypeError: supabase.from(...).select(...).eq(...).single is not a function`
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Blocking assertion failure:
- `FAIL  app/api/unified/events/route.integration.test.ts > GET /api/unified/events > TC-UE-SHARED-01: filters local events by personal toggle and shared calendar visibility`
- `AssertionError: expected [ Array(2) ] to have a length of 1 but got 2`
- Location: `app/api/unified/events/route.integration.test.ts:491:25`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

### Next-day priority order (updated)
1. Fix `TC-UE-SHARED-01` regression in unified events local/shared visibility filtering (`app/api/unified/events/route.ts`) and re-run targeted suite to green.
2. Add focused integration coverage for personal toggle × shared-calendar visibility permutations (owner/shared/private + hidden/visible combinations).
3. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review), and wire it into nightly execution.
4. Promote the Vitest targeted integration command to required pre-merge CI with machine-readable artifact output and expected-error marker classification.
5. Triage and resolve the Vite CJS deprecation warning path so nightly output stays high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Patch shared-visibility filtering for `TC-UE-SHARED-01` and validate with file-scoped rerun + full targeted nightly suite.
- **12–24h:** Add regression tests for shared/personal visibility matrix and codify precedence rules in unified events contract notes.
- **24–36h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with smoke flow: connect stub → unified sync trigger → unified events visible.
- **36–48h:** Expand e2e with mirror + needs_review assertions and wire nightly artifact generation + CI gating for targeted integration suite.

## Nightly TDD Wrap-up (2026-03-20, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror + reconciliation integration surfaces

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **FAIL**: 1 test file failed, 1 test failed, 168 tests passed (169 total).
- **Runtime**: 544ms total (Vitest duration output).
- **Primary regression**: `TC-UE-SHARED-01` in `app/api/unified/events/route.integration.test.ts` returns 2 events instead of expected 1.
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests and `@playwright/test` dependency not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (exact stderr markers)
Expected-path stderr markers still observed:
- `[unified/events] negotiation injection failed: TypeError: supabase.from(...).select(...).eq(...).single is not a function`
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Blocking assertion failure:
- `FAIL  app/api/unified/events/route.integration.test.ts > GET /api/unified/events > TC-UE-SHARED-01: filters local events by personal toggle and shared calendar visibility`
- `AssertionError: expected [ Array(2) ] to have a length of 1 but got 2`
- Location: `app/api/unified/events/route.integration.test.ts:491:25`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

### Next-day priority order (updated)
1. Fix `TC-UE-SHARED-01` regression in unified events local/shared visibility filtering and re-run the targeted nightly suite to green.
2. Add focused integration coverage for personal toggle × shared-calendar visibility permutations (owner/shared/private edge cases).
3. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review), and wire it into nightly execution.
4. Promote the Vitest targeted integration command to required pre-merge CI with machine-readable artifact output and expected-error marker classification.
5. Triage and resolve the Vite CJS deprecation warning path so nightly output remains high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Patch shared-visibility filtering (`TC-UE-SHARED-01`) in `app/api/unified/events/route.ts`; validate with file-scoped rerun then full targeted nightly suite.
- **12–24h:** Add regression tests for shared/personal visibility matrix and document precedence rules in unified events contract notes.
- **24–36h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with smoke flow: connect stub → unified sync trigger → unified events visible.
- **36–48h:** Expand e2e with mirror + needs_review assertions and wire nightly artifact generation + CI gating for targeted integration suite.

## Nightly TDD Wrap-up (2026-03-19, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror + reconciliation integration surfaces

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **FAIL**: 1 test file failed, 1 test failed, 167 tests passed (168 total).
- **Runtime**: 755ms total (Vitest duration output).
- **Primary regression**: `TC-UE-SHARED-01` in `app/api/unified/events/route.integration.test.ts` returns 2 events instead of expected 1.
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests and `@playwright/test` dependency not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (exact stderr markers)
Expected-path stderr markers still observed:
- `[unified/events] negotiation injection failed: TypeError: supabase.from(...).select(...).eq(...).single is not a function`
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

New blocking assertion failure:
- `FAIL  app/api/unified/events/route.integration.test.ts > GET /api/unified/events > TC-UE-SHARED-01: filters local events by personal toggle and shared calendar visibility`
- `AssertionError: expected [ Array(2) ] to have a length of 1 but got 2`
- Location: `app/api/unified/events/route.integration.test.ts:491:25`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

### Next-day priority order (updated)
1. Fix `TC-UE-SHARED-01` regression in unified events local/shared visibility filtering and re-run the targeted nightly suite to green.
2. Add focused integration coverage for personal toggle × shared-calendar visibility permutations (owner/shared/private edge cases).
3. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review), and wire it into nightly execution.
4. Promote the Vitest targeted integration command to required pre-merge CI with machine-readable artifact output and expected-error marker classification.
5. Triage and resolve the Vite CJS deprecation warning path so nightly output remains high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Patch shared-visibility filtering (`TC-UE-SHARED-01`) in `app/api/unified/events/route.ts`; validate with file-scoped rerun then full targeted nightly suite.
- **12–24h:** Add regression tests for shared/personal visibility matrix and document precedence rules in unified events contract notes.
- **24–36h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with smoke flow: connect stub → unified sync trigger → unified events visible.
- **36–48h:** Expand e2e with mirror + needs_review assertions and wire nightly artifact generation + CI gating for targeted integration suite.

## Nightly TDD Wrap-up (2026-03-18, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror + reconciliation integration surfaces

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **FAIL**: 1 test file failed, 1 test failed, 166 tests passed (167 total).
- **Runtime**: 731ms total (Vitest duration output).
- **Primary regression**: `TC-UE-SHARED-01` in `app/api/unified/events/route.integration.test.ts` now returns 2 events instead of expected 1.
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests and dependency not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (exact stderr markers)
Expected-path stderr markers still observed:
- `[unified/events] negotiation injection failed: TypeError: supabase.from(...).select(...).eq(...).single is not a function`
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

New blocking assertion failure:
- `FAIL  app/api/unified/events/route.integration.test.ts > GET /api/unified/events > TC-UE-SHARED-01: filters local events by personal toggle and shared calendar visibility`
- `AssertionError: expected [ Array(2) ] to have a length of 1 but got 2`
- Location: `app/api/unified/events/route.integration.test.ts:491:25`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

### Next-day priority order (updated)
1. Fix `TC-UE-SHARED-01` regression in unified events filtering (personal toggle/shared visibility logic), then re-run the targeted nightly suite until green.
2. Add focused integration coverage around shared-calendar visibility + personal toggle permutations to prevent recurrence.
3. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review), and wire it into nightly execution so we stop relying on integration-only signal.
4. Promote the current Vitest integration command to required pre-merge CI with machine-readable artifact output and expected-error marker classification.
5. Address Vite CJS deprecation warning path so nightly output remains high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Reproduce and patch shared-visibility filter regression (`TC-UE-SHARED-01`), then verify with file-scoped and full targeted nightly suite reruns.
- **12–24h:** Add regression-focused integration tests for shared/personal visibility matrix and document expected precedence rules in unified events contract notes.
- **24–36h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with smoke path: connect stub → unified sync trigger → unified events visible.
- **36–48h:** Add mirror + needs_review assertions to e2e flow and wire nightly artifact emission + CI gate for targeted integration suite.

---

## Nightly TDD Wrap-up (2026-03-17, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror + reconciliation integration surfaces

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **PASS**: 6 test files, 166 tests passed.
- **Runtime**: 598ms total (Vitest duration output).
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests and dependency not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (exact stderr markers)
These were emitted by tests that intentionally validate failure handling and error observability:
- `[unified/events] negotiation injection failed: TypeError: supabase.from(...).select(...).eq(...).single is not a function`
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

No unexpected runtime failures or regressions were observed in the targeted suite.

### Next-day priority order (updated)
1. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review), and wire it into nightly execution so we stop relying on integration-only signal.
2. Promote the current Vitest integration command to required pre-merge CI (unified events/sync/needs_review + google mirror/connection + reconciliation) with machine-readable artifact output.
3. Expand mirror contract coverage for update/cancel parity and verify `event_links` idempotent link reuse in reconciliation flows.
4. Add token-expiry/refresh-path integration tests on unified sync (refresh success + refresh failure + surfaced needs_review behavior where applicable).
5. Address the Vite CJS deprecation warning path so nightly output remains high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) and add one smoke path: connect stub → unified sync trigger → unified events visible.
- **12–24h:** Add mirror assertions to e2e flow (confirm local event → mirror created/linked) and needs_review surfacing check.
- **24–36h:** Add integration coverage for sync token refresh/expiry branches and mirror update/cancel reconciliation parity with deterministic fixtures.
- **36–48h:** Wire nightly output artifact (summary + stderr excerpts + expected-error markers), add CI gate for targeted integration suite, and publish triage template.

---

## Nightly TDD Wrap-up (2026-03-16, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror + reconciliation integration surfaces

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **PASS**: 6 test files, 164 tests passed.
- **Runtime**: 775ms total (Vitest duration output).
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (exact stderr markers)
These were emitted by tests that intentionally validate failure handling and error observability:
- `[unified/events] negotiation injection failed: TypeError: supabase.from(...).select(...).eq(...).single is not a function`
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

No unexpected runtime failures or regressions were observed in the targeted suite.

### Next-day priority order (updated)
1. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review), and wire it into nightly execution so we stop relying on integration-only signal.
2. Promote the current Vitest integration command to required pre-merge CI (unified events/sync/needs_review + google mirror/connection + reconciliation) with machine-readable artifact output.
3. Expand mirror contract coverage for update/cancel parity and verify `event_links` idempotent link reuse in reconciliation flows.
4. Add token-expiry/refresh-path integration tests on unified sync (refresh success + refresh failure + surfaced needs_review behavior where applicable).
5. Address the Vite CJS deprecation warning path so nightly output remains high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) and add one smoke path: connect stub → unified sync trigger → unified events visible.
- **12–24h:** Add mirror assertions to e2e flow (confirm local event → mirror created/linked) and needs_review surfacing check.
- **24–36h:** Add integration coverage for sync token refresh/expiry branches and mirror update/cancel reconciliation parity with deterministic fixtures.
- **36–48h:** Wire nightly output artifact (summary + stderr excerpts + expected-error markers), add CI gate for targeted integration suite, and publish triage template.

---

## Nightly TDD Wrap-up (2026-03-15, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google mirror integration surface

### Command
- `npx vitest run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts`

### Result summary
- **PASS**: 4 test files, 143 tests passed.
- **Runtime**: 949ms total (Vitest duration output).
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (expected-path error assertions)
These were emitted to stderr by tests that intentionally validate failure handling:
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

No unexpected runtime failures or regressions were observed in the targeted suite.

### Next-day priority order (updated)
1. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review) and wire it into nightly so we are not integration-only.
2. Restore expanded nightly targeted suite to include `googleConnection` + reconciliation worker tests alongside current unified + mirror coverage, then pin as required pre-merge CI gate.
3. Expand mirror contract coverage for **update + cancel** parity (not just create), including explicit `event_links` idempotency/link-reuse and remote-cancel assertions.
4. Add token-expiry/refresh-path integration tests on unified sync (refresh success + refresh failure + surfaced needs_review behavior).
5. Triage and resolve the Vite CJS deprecation warning path so nightly logs remain high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Scaffold Playwright baseline (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with one smoke path: mocked connect → unified sync trigger → unified events visible.
- **12–24h:** Add e2e assertions for confirm→mirror creation and needs_review surfacing from conflict fixture.
- **24–36h:** Add Vitest cases for mirror update/cancel + sync token refresh branches (success/failure) with deterministic fixtures.
- **36–48h:** Reinstate expanded nightly command (including googleConnection + reconciliation), emit artifact summary (pass/fail, runtime, expected stderr markers), and wire CI required check.

---

## Nightly TDD Wrap-up (2026-03-14, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google mirror integration surface

### Command
- `npx vitest run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts`

### Result summary
- **PASS**: 4 test files, 142 tests passed.
- **Runtime**: 663ms total (Vitest duration output).
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (expected-path error assertions)
These were emitted to stderr by tests that intentionally validate failure handling:
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

No unexpected runtime failures or regressions were observed in the targeted suite.

### Next-day priority order (updated)
1. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review) and wire it into nightly so we are not integration-only.
2. Restore expanded nightly targeted suite to include `googleConnection` + reconciliation worker tests alongside current unified + mirror coverage, then pin as required pre-merge CI gate.
3. Expand mirror contract coverage for **update + cancel** parity (not just create), including explicit `event_links` idempotency/link-reuse and remote-cancel assertions.
4. Add token-expiry/refresh-path integration tests on unified sync (refresh success + refresh failure + surfaced needs_review behavior).
5. Triage and resolve the Vite CJS deprecation warning path so nightly logs remain high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Scaffold Playwright baseline (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with one smoke path: mocked connect → unified sync trigger → unified events visible.
- **12–24h:** Add e2e assertions for confirm→mirror creation and needs_review surfacing from conflict fixture.
- **24–36h:** Add Vitest cases for mirror update/cancel + sync token refresh branches (success/failure) with deterministic fixtures.
- **36–48h:** Reinstate expanded nightly command (including googleConnection + reconciliation), emit artifact summary (pass/fail, runtime, expected stderr markers), and wire CI required check.

---

## Nightly TDD Wrap-up (2026-03-13, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google mirror integration surface

### Command
- `npx vitest run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts`

### Result summary
- **PASS**: 4 test files, 142 tests passed.
- **Runtime**: 402ms total (Vitest duration output).
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (expected-path error assertions)
These were emitted to stderr by tests that intentionally validate failure handling:
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

No unexpected runtime failures or regressions were observed in the targeted suite.

### Next-day priority order (updated)
1. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review) and wire it into nightly so we are not integration-only.
2. Restore expanded nightly targeted suite to include `googleConnection` + reconciliation worker tests alongside current unified + mirror coverage, then pin as required pre-merge CI gate.
3. Expand mirror contract coverage for **update + cancel** parity (not just create), including explicit `event_links` idempotency/link-reuse and remote-cancel assertions.
4. Add token-expiry/refresh-path integration tests on unified sync (refresh success + refresh failure + surfaced needs_review behavior).
5. Triage and resolve the Vite CJS deprecation warning path so nightly logs remain high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Scaffold Playwright baseline (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with one smoke path: mocked connect → unified sync trigger → unified events visible.
- **12–24h:** Add e2e assertions for confirm→mirror creation and needs_review surfacing from conflict fixture.
- **24–36h:** Add Vitest cases for mirror update/cancel + sync token refresh branches (success/failure) with deterministic fixtures.
- **36–48h:** Reinstate expanded nightly command (including googleConnection + reconciliation), emit artifact summary (pass/fail, runtime, expected stderr markers), and wire CI required check.

---

## Nightly TDD Wrap-up (2026-03-12, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google mirror integration surface

### Command
- `npx vitest run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts`

### Result summary
- **PASS**: 4 test files, 142 tests passed.
- **Runtime**: 680ms total (Vitest duration output).
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (expected-path error assertions)
These were emitted to stderr by tests that intentionally validate failure handling:
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

No unexpected runtime failures or regressions were observed in the targeted suite.

### Next-day priority order (updated)
1. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review) and wire it into nightly so we are not integration-only.
2. Restore expanded nightly targeted suite to include `googleConnection` + reconciliation worker tests alongside current unified + mirror coverage, then pin as required pre-merge CI gate.
3. Expand mirror contract coverage for **update + cancel** parity (not just create), including explicit `event_links` idempotency/link-reuse and remote-cancel assertions.
4. Add token-expiry/refresh-path integration tests on unified sync (refresh success + refresh failure + surfaced needs_review behavior).
5. Triage and resolve the Vite CJS deprecation warning path so nightly logs remain high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Scaffold Playwright baseline (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with one smoke path: mocked connect → unified sync trigger → unified events visible.
- **12–24h:** Add e2e assertions for confirm→mirror creation and needs_review surfacing from conflict fixture.
- **24–36h:** Add Vitest cases for mirror update/cancel + sync token refresh branches (success/failure) with deterministic fixtures.
- **36–48h:** Reinstate expanded nightly command (including googleConnection + reconciliation), emit artifact summary (pass/fail, runtime, expected stderr markers), and wire CI required check.

---

## Nightly TDD Wrap-up (2026-03-11, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google mirror integration surface

### Command
- `npx vitest run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts`

### Result summary
- **PASS**: 4 test files, 142 tests passed.
- **Runtime**: 602ms total (Vitest duration output).
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (expected-path error assertions)
These were emitted to stderr by tests that intentionally validate failure handling:
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

No unexpected runtime failures or regressions were observed in the targeted suite.

### Next-day priority order (updated)
1. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review) and wire it into nightly so we are not integration-only.
2. Restore expanded nightly targeted suite to include `googleConnection` + reconciliation worker tests alongside current unified + mirror coverage, then pin as required pre-merge CI gate.
3. Expand mirror contract coverage for **update + cancel** parity (not just create), including explicit `event_links` idempotency/link-reuse and remote-cancel assertions.
4. Add token-expiry/refresh-path integration tests on unified sync (refresh success + refresh failure + surfaced needs_review behavior).
5. Triage and resolve the Vite CJS deprecation warning path so nightly logs remain high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Scaffold Playwright baseline (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with one smoke path: mocked connect → unified sync trigger → unified events visible.
- **12–24h:** Add e2e assertions for confirm→mirror creation and needs_review surfacing from conflict fixture.
- **24–36h:** Add Vitest cases for mirror update/cancel + sync token refresh branches (success/failure) with deterministic fixtures.
- **36–48h:** Reinstate expanded nightly command (including googleConnection + reconciliation), emit artifact summary (pass/fail, runtime, expected stderr markers), and wire CI required check.

---

## Nightly TDD Wrap-up (2026-03-10, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google mirror integration surface

### Command
- `npx vitest run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts`

### Result summary
- **PASS**: 4 test files, 142 tests passed.
- **Runtime**: 730ms total (Vitest duration output).
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (expected-path error assertions)
These were emitted to stderr by tests that intentionally validate failure handling:
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

No unexpected runtime failures or regressions were observed in the targeted suite.

### Next-day priority order (updated)
1. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review) and add it to nightly so we are not integration-only.
2. Restore full nightly targeted suite to include `googleConnection` + reconciliation worker tests alongside current unified + mirror coverage, then pin as required pre-merge CI gate.
3. Expand mirror contract coverage for **update + cancel** parity (not just create), including explicit `event_links` idempotency/link-reuse and remote-cancel assertions.
4. Add token-expiry/refresh-path integration tests on unified sync (refresh success + refresh failure + surfaced needs_review behavior).
5. Triage and resolve the Vite CJS deprecation warning path so nightly logs remain high-signal.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Scaffold Playwright baseline (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) with one smoke path: mocked connect → unified sync trigger → unified events visible.
- **12–24h:** Add e2e assertions for confirm→mirror creation and needs_review surfacing from conflict fixture.
- **24–36h:** Add Vitest cases for mirror update/cancel + sync token refresh branches (success/failure) with deterministic fixtures.
- **36–48h:** Reinstate expanded nightly command (including googleConnection + reconciliation), emit artifact summary (pass/fail, runtime, expected stderr markers), and wire CI required check.

---

## Nightly TDD Wrap-up (2026-03-08, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror integration surface
- Reconciliation worker behavior

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **PASS**: 6 test files, 158 tests passed.
- **Runtime**: 455ms total (Vitest duration output).
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (expected-path error assertions)
These were emitted to stderr by tests that intentionally validate failure handling:
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

Additional non-blocking warning observed:
- `The CJS build of Vite's Node API is deprecated` (from Vitest startup)

No unexpected runtime failures or regressions were observed in the targeted suite.

### Next-day priority order (updated)
1. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review), and wire it into nightly execution so we stop relying on integration-only signal.
2. Promote the current Vitest integration command to required pre-merge CI (unified events/sync/needs_review + google mirror/connection + reconciliation) with machine-readable artifact output.
3. Expand mirror contract coverage for **update + cancel** parity (not just create), including explicit `event_links` idempotency, link-reuse, and remote-cancel assertions.
4. Add token-expiry/refresh-path integration tests on unified sync (refresh success + refresh failure + surfaced needs_review behavior where applicable).
5. Address the Vite CJS deprecation warning path (tooling migration check) so nightly output stays signal-dense.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) and add one smoke path: connect stub → unified sync trigger → unified events visible.
- **12–24h:** Add mirror assertions to e2e flow (confirm local event → mirror created/linked) and needs_review surfacing check.
- **24–36h:** Add Vitest coverage for mirror update/cancel and sync token refresh branches; include deterministic fixtures for token-expired + refresh-failed states.
- **36–48h:** Wire nightly output artifact (summary + stderr excerpts + expected-error markers), add CI gate for targeted integration suite, and publish triage template.

---

## Nightly TDD Wrap-up (2026-03-07, 9:30 PM ET)

### Scope run tonight
- Unified events integration path
- Unified sync Google path
- Needs-review/conflict behavior
- Google connection + mirror integration surface
- Reconciliation worker behavior

### Command
- `npm test -- --run app/api/unified/events/route.integration.test.ts app/api/unified/sync/route.integration.test.ts app/api/unified/needs-review/route.integration.test.ts lib/integrations/googleMirror.test.ts lib/integrations/googleConnection.test.ts lib/integrations/syncWorker.reconciliation.test.ts`

### Result summary
- **PASS**: 6 test files, 158 tests passed.
- **Runtime**: 732ms total (Vitest duration output).
- **E2E availability**: No Playwright/e2e harness detected in this repo snapshot (`playwright` config/tests not present), so only integration-level execution was run tonight.

### Logged failure outputs observed during test run (expected-path error assertions)
These were emitted to stderr by tests that intentionally validate failure handling:
- `[unified/needs-review] count query failed { message: 'boom-count' }`
- `[unified/needs-review] list query failed { message: 'boom-list' }`
- `[unified/needs-review] auth error { message: 'token expired' }`
- `[unified/needs-review] unhandled error Error: supabase init failed`

No unexpected runtime failures or regressions were observed in the targeted suite.

### Next-day priority order (updated)
1. Stand up Playwright baseline for Google-first critical path (connect → sync → confirm mirror → conflict/needs_review), and wire it into nightly execution so we stop relying on integration-only signal.
2. Promote the current Vitest integration command to required pre-merge CI (unified events/sync/needs_review + google mirror/connection + reconciliation) with machine-readable artifact output.
3. Expand mirror contract coverage for **update + cancel** parity (not just create), including explicit `event_links` idempotency, link-reuse, and remote-cancel assertions.
4. Add token-expiry/refresh-path integration tests on unified sync (refresh success + refresh failure + surfaced needs_review behavior where applicable).
5. Publish a compact nightly artifact (pass/fail, duration, stderr snippets) for morning triage, including expected-error markers to avoid false alarms.

### 48h execution plan (aligned to this implementation doc)
- **0–12h:** Scaffold Playwright (`playwright.config.ts`, `tests/e2e/google-first.spec.ts`) and add one smoke path: connect stub → unified sync trigger → unified events visible.
- **12–24h:** Add mirror assertions to e2e flow (confirm local event → mirror created/linked) and needs_review surfacing check.
- **24–36h:** Add Vitest coverage for mirror update/cancel and sync token refresh branches; include deterministic fixtures for token-expired + refresh-failed states.
- **36–48h:** Wire nightly output artifact (summary + stderr excerpts + expected-error markers), add CI gate for targeted integration suite, and publish triage template.

This plan aligns to `../SmartCalendar_Integration_Plan.clean.txt` and current code in `mvp-web`.

## 0) Current State Snapshot (what exists now)

- **DB foundation is mostly present** via Supabase migrations:
  - `calendar_integrations` expanded (status, scopes, sync_cursor, token fields)
  - `external_calendars`, `external_events`, `event_links`, `sync_runs`, `audit_events`
- **Canvas sync exists** (`lib/integrations/canvas.ts`, `lib/integrations/syncWorker.ts`) and is scheduled via Edge Function (`supabase/functions/auto-canvas-sync`).
- **Unified read endpoint exists**: `GET /api/unified/events` (currently canvas + local, google placeholder).
- **Google integration exists only as raw read helpers** (`lib/integrations/google.ts`) and lightweight endpoints under `/api/integrations/google/*`.
- **Gap:** no unified Google OAuth connection/callback persistence + no outbound mirror + no reconciliation queue implementation for Google.

---

## 1) Target Architecture (Google-first, unified API)

Frontend and workers talk to unified API only:

1. `POST /api/unified/connections` (connect provider)
2. `GET /api/unified/calendars`
3. `GET /api/unified/events`
4. `POST /api/unified/sync`
5. `GET /api/unified/sync/status`
6. `POST /api/unified/events/propose`
7. `POST /api/unified/events/confirm`

Keep existing provider-specific routes for debugging, but mark internal-only.

---

## 2) OAuth Scopes + Auth Flow

## Google scopes (MVP)

Required:
- `openid`
- `email`
- `profile`
- `https://www.googleapis.com/auth/calendar` (read/write mirror)

Optional (if draft email generated from Gmail API in-app):
- `https://www.googleapis.com/auth/gmail.compose`

If draft email is generated as text only (no Gmail write), **do not request Gmail scope**.

## OAuth endpoints to implement

- `POST /api/unified/connections`
  - body: `{ provider: "google" }`
  - returns auth URL + state nonce
- `GET /api/unified/connections/callback/google`
  - validates state
  - exchanges code for tokens
  - upserts `calendar_integrations` row (`provider='google'`, `access_token`, `refresh_token`, `token_expires_at`, `scopes`, `status='active'`)

Implementation note:
- Current `NextAuth` Google provider (`app/api/auth/[...nextauth]/route.ts`) does not yet persist calendar integration tokens to `calendar_integrations`; add callback bridge or use direct OAuth flow for unified integration.

---

## 3) DB Dependencies / Required Schema Adjustments

Existing tables are usable. Add/fix these for Google-first parity:

1. **calendar_integrations**
   - Ensure token fields used consistently (`access_token` / `refresh_token`) and deprecate legacy provider-specific names (`canvas_access_token`, etc.) in code path.
   - Ensure unique active provider per user if desired:
     - partial unique index `(user_id, provider)` where status='active'

2. **external_calendars**
   - store Google `calendarList.id` in `external_id`
   - `is_primary` from Google `primary`

3. **external_events**
   - store Google event ID in `external_event_id`
   - `source_metadata` should include:
     - `etag`, `htmlLink`, `organizer`, `attendees`, `recurringEventId`, `iCalUID`, `meetLink`

4. **event_links**
   - `link_type='mirror'` used for local confirmed commitments mirrored to Google

5. **user_events** (dependency from lifecycle)
   - ensure status enum/domain supports: `proposed|tentative|confirmed|needs_review|completed|canceled`
   - if currently free text, enforce check constraint to avoid drift

6. **audit_events**
   - use normalized event types from plan (`ingest|propose|confirm|needs_review|cancel|merge|sync_start|sync_end`)

---

## 4) Concrete API Endpoints (Implementation Contract)

## Connection + calendar surfaces

- `POST /api/unified/connections`
  - create/start OAuth for `google|canvas`
- `DELETE /api/unified/connections/:id`
  - revoke + set `status='revoked'`
- `GET /api/unified/calendars`
  - reads `external_calendars` by user

## Sync orchestration

- `POST /api/unified/sync`
  - body: `{ connectionId?: string, provider?: "google"|"canvas" }`
  - triggers worker run
- `GET /api/unified/sync/status`
  - returns latest `sync_runs` per connection

## Event lifecycle

- `GET /api/unified/events?start=...&end=...&calendarIds[]=...`
  - include google + canvas + local
- `POST /api/unified/events/propose`
  - create local `user_events(status='proposed')` from external event
- `POST /api/unified/events/confirm`
  - transition to `confirmed`
  - create/update Google mirror if connection active

## Support endpoints (new)

- `POST /api/unified/google/mirror/upsert`
  - internal-only, writes Google event for confirmed local event
- `POST /api/unified/google/mirror/delete`
  - internal-only, deletes/cancels mirrored event
- `POST /api/unified/google/meet-link`
  - internal-only helper (conferenceData createRequest)
- `POST /api/unified/communications/draft`
  - generates draft email body from conflict/change context (AI text generation only unless Gmail scope enabled)

---

## 5) Inbound Sync (Google -> external_events)

Build `lib/integrations/googleAdapter.ts` with same shape as Canvas adapter:

- `listCalendars(connection)`
- `listEvents(connection, windowOrSyncToken)`
- `getSyncCursor(connection)`
- `setSyncCursor(connection, cursor)`

Sync behavior:
1. First run: windowed pull `[now-30d, now+120d]`
2. Save returned `nextSyncToken` to `calendar_integrations.sync_cursor`
3. Subsequent runs: use `syncToken`
4. On `410 Gone`: clear cursor, rerun full window pull
5. Upsert to `external_events` with content hash diffing
6. Stale/cancel rules:
   - status=`cancelled` => set stale/canceled semantics
   - unseen in window => `is_stale=true`

---

## 6) Outbound Mirror (confirmed commitments -> Google)

Trigger points:
- confirmation (`/api/unified/events/confirm`)
- update of confirmed event
- cancellation/deletion of confirmed event

Rules:
- Mirror **only** `user_events.status='confirmed'`
- Maintain one mirror link in `event_links(link_type='mirror')`

Flow:
1. On confirm, create Google event (`events.insert`) on selected calendar (default primary)
2. Store link in `event_links` to matching `external_events` mirror row
3. On local edit, patch remote (`events.patch`) by linked external event id
4. On local cancel, set remote to cancelled (or delete per policy)

Idempotency key:
- use existing link first; else query by deterministic `iCalUID` pattern `smartcalendar-{user_event_id}` in metadata

---

## 7) Google Meet Link Creation

For confirmed commitments where user requests Meet:
- call `events.insert`/`events.patch` with:
  - `conferenceData.createRequest.requestId = uuid`
  - `conferenceDataVersion=1`
- persist generated `hangoutLink`/`conferenceData.entryPoints` in `external_events.source_metadata.meetLink`
- reflect back to `user_events.location` or dedicated meeting_link field

---

## 8) Draft Email Generation Flow

MVP-safe default (no Gmail write scope):
1. `POST /api/unified/communications/draft`
2. Input: `user_event_id`, audience (`professor|team|custom`), tone
3. Output: `{ subject, body_text, body_html }`
4. User copies/sends externally

Optional Phase 2 (if Gmail compose scope granted):
- add `provider='gmail'` draft writer that creates actual Gmail draft

---

## 9) Conflict + Reconciliation

Decision table (enforce in worker/service):

- external changed + local proposed/tentative => auto-update local
- external changed + local confirmed => set local `needs_review`, log audit
- external canceled + local proposed/tentative => cancel local
- external canceled + local confirmed => `needs_review` + user notification

Implementation objects:
- service `lib/integrations/reconciliation.ts`
- UI list endpoint `GET /api/unified/events/review`
- action endpoint `POST /api/unified/events/review/:id` (`accept_remote|keep_local|dismiss`)

---

## 10) E2E + Integration Test Plan

Testing stack in repo today is Vitest. Add Playwright for API+UI E2E.

## Integration tests (Vitest)

1. **OAuth token persistence**
   - callback stores tokens/scopes/status in `calendar_integrations`
2. **Google sync token lifecycle**
   - first run stores `nextSyncToken`
   - 410 clears cursor + retries full sync
3. **Idempotent upsert**
   - duplicate ingest => no duplicate external row
4. **Reconciliation transitions**
   - confirmed + remote change => `needs_review`
5. **Mirror write**
   - confirm event creates `event_links(link_type='mirror')`

## E2E tests (Playwright)

1. Connect Google account -> calendars appear
2. Trigger sync -> external events visible in unified events
3. Confirm proposed event -> mirrored to Google calendar
4. Edit confirmed local event -> Google event updated
5. Cancel confirmed local event -> Google mirror canceled
6. Create confirmed event with Meet requested -> meet link present
7. Conflict case: remote date change after local confirm -> banner + review item
8. Draft email generation from conflict screen returns populated subject/body
9. Token expiry path: refresh success and refresh failure outcomes
10. Timezone correctness (PST source rendered EST user)

---

## 11) Execution Order

## Next 48 hours (high-confidence delivery)

1. **Unify auth/token persistence for Google**
   - implement `/api/unified/connections` + callback
   - persist scopes/tokens in `calendar_integrations`
2. **Google adapter skeleton + inbound sync**
   - list calendars/events + sync token handling
   - wire `POST /api/unified/sync` for google path
3. **Unified events endpoint parity**
   - make `GET /api/unified/events` return google + canvas + local
4. **Confirm -> Google mirror v1**
   - on confirm create google event + event_link mirror
5. **Initial tests**
   - Vitest integration for oauth persistence, sync token, mirror creation

## Next 7 days

Day 3-4:
- Reconciliation engine + needs_review queue endpoints/UI badge
- external cancellation semantics

Day 5:
- Meet link creation endpoint + confirm flow integration
- store/retrieve meeting links

Day 6:
- Draft email generation endpoint + conflict context templating

Day 7:
- Playwright E2E pass across happy/edge paths
- runbook + observability polish (`sync_runs`, audit dashboards)

---

## 12) Critical Risks / Notes

- Current code mixes legacy and unified connection fields (e.g., `canvas_access_token` vs `access_token`, `user_email` lookups). Normalize now to avoid auth regressions.
- `source`/status semantics on `user_events` need strict schema contract before reconciliation logic expands.
- Google webhook (`watch`) is not required for MVP; polling is sufficient.
- Keep Canvas read-only; Google write limited to mirror events for confirmed commitments only.
