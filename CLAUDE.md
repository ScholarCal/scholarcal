# CLAUDE.md

## SmartCalendar Repository Guide

This file provides project-specific instructions for coding agents (Claude/Codex/etc.) working in this repository.

---

## Project

- **Name:** SmartCalendar
- **Stack:** Next.js (App Router) + TypeScript + Supabase
- **Root:** repo root (`app/`, `lib/`, `src/` all live directly here — there is no separate `mvp-web/` directory).
- **Primary focus:** calendar ingestion/sync, AI scheduling, integrations (Canvas/Google/Microsoft), reliable event UX.

---

## Spec

- Normative target behavior, requirement IDs, and the spec-driven change workflow live in `docs/spec/MASTER_SPEC.md` (section 11: requirement → acceptance-matrix entry → failing test → implement → verify → update `docs/spec/capabilities.yaml` with evidence).
- Current per-capability status is tracked in `docs/spec/capabilities.yaml`, cross-referenced to `docs/spec/acceptance-matrix.md`.
- "Protected Surface" banners (`MASTER_SPEC.md` section 13) mark code that must not regress silently — read them before touching voice capture, meeting capture, or the contacts/agent privacy boundary.

---

## Spec Maintenance (Mandatory)

When a change is requested and implementation decisions are made — whether the change is a new feature, a behavior fix, a design decision, or a configuration choice — the spec MUST be updated as part of the same work. This is not optional and is not deferred to a follow-up.

**The update chain:**

1. **`docs/spec/MASTER_SPEC.md`** — If the decision introduces, changes, or removes a normative requirement, update the relevant section. Assign a new requirement ID if needed (follow the existing `SYS-NNN`, `CAL-NNN`, etc. format for the relevant module). If no requirement changes, explicitly note why in the commit message.

2. **`docs/spec/acceptance-matrix.md`** — Add or update the acceptance-matrix entry for every requirement touched. Each entry MUST have: requirement ID, description, test reference or "manual" if not automatable, and current status (`passing` / `failing` / `manual`).

3. **`docs/spec/capabilities.yaml`** — After implementation and test verification, update the capability entry with evidence: test name, pass date, and commit SHA. A capability MUST NOT be marked `implemented` without test evidence.

**When a decision is made but implementation is deferred:**

Update `MASTER_SPEC.md` and `acceptance-matrix.md` with the requirement and a `planned` status. Add a `TODO` in `capabilities.yaml`. This ensures the decision is tracked even before code is written.

**The workflow (from `MASTER_SPEC.md` section 11):**

```
requirement → acceptance-matrix entry → failing test → implement → verify → update capabilities.yaml
```

Skipping any step means the spec diverges from the codebase. When the spec diverges, the next agent cannot trust either one.

---

## Runbook

### Local development

```bash
npm run dev
```

- Dev server runs on **port 3001**.

### Full local stack (Next.js + Nyquest)

```bash
npm run dev:full
```

### Tests

```bash
npm test
# or targeted
npx vitest run <path-to-test>
```

### iOS device builds

- Device and TestFlight builds come from `main` only, never a feature or candidate branch. See `docs/runbooks/ios-device-builds.md`.
- `mobile/src/lib/iosLookContract.test.ts` guards the iOS look (native Liquid Glass tab bar, glass buttons, sticky per-month labels, sideways swipe); do not weaken it to get green.

### Build

```bash
npm run build
```

---

## Environment Expectations

Key env vars (see `.env.example`):

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `OPENAI_API_KEY`
- `OPENAI_BASE_URL` (Nyquest proxy in dev)

OAuth:
- Google: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`
- Microsoft: `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_REDIRECT_URI`

---

## Database / Migrations Rules

1. **Never assume schema parity** across environments.
2. Before relying on `upsert(..., { onConflict: 'a,b' })`, verify a matching unique index/constraint exists.
3. Prefer additive, idempotent SQL (`IF EXISTS` / `IF NOT EXISTS`).
4. If migration hits extension-specific objects (e.g. `cron.*`), guard with schema existence checks.

---

## Integration Conventions

### Google / Microsoft sync

- Keep worker behavior deterministic and test-driven.
- Cursor/sync-token parsing must be defensive (malformed persisted data should not crash sync).
- Preserve incremental sync semantics across pagination.

### Conferencing

- Event commits should succeed even if meeting-link creation fails.
- Surface conferencing result in API response instead of throwing hard failures.

---

## API Design Guidelines

- Prefer explicit status + payload shapes.
- Keep error strings actionable.
- For auth-sensitive routes, prefer `supabase.auth.getUser()` over relying on session payload trust.

---

## Engineering Standards: Object-Oriented Design

ScholarCal is an object-oriented codebase. New domain logic is expressed as types and
objects with behavior, not as growing modules of free functions and flags.

**SOLID is the default.**

- **Single responsibility** — a class or module has one reason to change. A composer that
  also decides who to send to is two responsibilities, and one of them will rot.
- **Open/closed** — adding a case (a new agent transport, a new outreach vertical, a new
  calendar source) SHOULD mean adding a type or registry entry, not editing a switch that
  every existing case depends on.
- **Liskov substitution** — a subtype MUST be usable anywhere its base is, without the
  caller checking which one it got.
- **Interface segregation** — prefer several narrow interfaces to one wide one. Callers
  should not depend on methods they never invoke.
- **Dependency inversion** — depend on abstractions. Application services take an
  interface; concrete providers (Google, Microsoft, Canvas, Twilio, Resend) are injected.

**Use patterns where they earn their place, not decoratively.**

| Kind | Use for |
|---|---|
| Creational (Factory, Builder, Singleton) | Selecting a provider implementation; assembling multi-step objects like negotiation proposals |
| Structural (Adapter, Decorator, Composite) | Wrapping third-party provider SDKs behind our own interface; layering retry, audit, or rate-limiting onto a transport without subclassing it |
| Behavioral (Strategy, Observer, Chain of Responsibility, Memento, State) | Ranking/selection policies; the negotiation state machine; eligibility and policy chains; undo |

**Do not** introduce a class where a pure function is genuinely clearer. Value objects and
predicates (`evaluateSmsConsent`, `evaluateOutreachEligibility`) stay pure and testable on
purpose: they are called from more than one layer and must give the same answer in each.
Prefer composition over inheritance, and never extend a class merely to reuse a method.

Normative requirements live in `docs/spec/MASTER_SPEC.md` section 3.

## Frontend UX Principles

- Avoid clutter: show sync actions only for connected providers.
- Reuse one modal/form system for create + edit where possible.
- Maintain consistent response contracts (e.g. conferencing object) across create/edit flows.

---

## Testing Strategy

- Add focused regression tests for each bugfix.
- Run smallest relevant test set first, then broaden.
- Do not mix unrelated refactors in bugfix commits.

---

## Commit Discipline

- Keep commits small and scoped.
- Use clear commit messages indicating intent and surface area.
- Include test evidence in PR/summary notes when possible.

---

## Known Pitfalls

- OAuth callback failures can be DB-schema related, not OAuth config.
- `ChunkLoadError` in dev is often stale build/process state; clean restart may be required.
- Mixed legacy/new schema states may require migration reconciliation.

---

## If You’re Unsure

1. Read current route + worker + tests first.
2. Reproduce with a targeted test.
3. Apply minimal patch.
4. Re-run targeted tests.
5. Document assumptions and remaining risk.

## Pull request hygiene (all agents)

Several agents (Claude Code, Codex, Hermes) work in this repo at once. Every open PR costs a paid AI review, so open fewer, cleaner PRs.

- **Check before opening.** Run `gh pr list --state open` first. If an open PR already covers the same feature or files, update that PR instead of opening a new one. If you're redoing it, close the old one and link the new one.
- **One concern per PR.** Don't bundle unrelated changes. Split them.
- **Never reuse a branch whose PR already merged.** Start a fresh branch from the latest default branch.
- **Rebase before claiming shared numbers or IDs.** Fetch and rebase onto the default branch before picking a migration number, spec or requirement ID, or version number. Parallel PRs have collided on these before.
- **Stacked PRs:** keep the PR chain in sync with the branches. Every branch that has new work needs a PR. Once the bottom PR merges, retarget the next one onto the default branch.
- **Evidence in the PR body:** say why it exists, what changed, and paste real test or CI output. Reviewers trust that evidence and don't rebuild everything.
- **Don't leave finished work in draft.** When it's done and green, mark it ready for review.

## Never remove what wasn't asked to be removed (owner rule, all agents and reviewers)

The owner decides what users see. Adding something new never licenses removing something old.

- Do not remove, replace or "consolidate" existing user-visible copy or features (taglines, headlines, footer lines, sections, buttons, pages, notification types, Accept/Decline actions) unless the owner's request explicitly names that exact item for removal. A report, positioning doc, SEO advice or "one consistent message" goal is not that request.
- When a new line or element is approved, add it alongside the existing ones (rotate, stack or alternate). Never swap the old one out.
- If you think something should go, keep it and list it in the PR body under "Decision needed" instead.
- Do not write tests that pin an item's absence ("retired variants are gone") unless the owner explicitly removed it.
- **Reviewers:** diff every removed user-visible string, element and test assertion. If the PR body doesn't quote the owner explicitly asking to remove it, mark it 🔄 CHANGES REQUESTED as an unrequested removal, even when everything else is fine.
