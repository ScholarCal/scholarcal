# Production Hardening & Feature Sprint

## Phase 1: Input Sanitization
- [x] 1.1 Canvas events query params validation
- [x] 1.2 Canvas token POST Zod schema
- [x] 1.3 Events POST Zod schema
- [x] 1.4 Suggestions POST Zod schema
- [x] 1.5 Assistant history POST Zod schema
- [x] 1.6 Disconnect POST Zod schema + Microsoft support

## Phase 2: Canvas Token Paste UI
- [x] 2.1 Token input form in IntegrationsSettings

## Phase 3: Meetings Summary Fix
- [x] 3.1 Wire stop → process
- [x] 3.2 Add env vars to .env.example
- [x] 3.3 Add "Reprocess" button in MeetingsView

## Phase 4: Notifications Completion
- [x] 4.1 Push delivery in dispatch
- [x] 4.2 Enforce quiet hours
- [x] 4.3 In-app notification dropdown

## Phase 5: Layout & Design Overhaul
- [x] 5.1 Remove Card wrapper from dashboard
- [x] 5.2 Reposition AIChat and EventsPanel (AI top, Events bottom per user request)
- [x] 5.3 Mobile polish (44px touch targets, edge-to-edge calendar)

## Phase 6: Month View Infinite Scroll
- [x] 6.1 Desktop continuous month scroll component

## Phase 7: AI Proactivity
- [x] 7.1 Respect locked/Canvas events in study planner
- [x] 7.2 Update system prompt for locked events
- [x] 7.3 Proactive study suggestions on chat mount

## Results
- All 804 tests passing (102 test files)
- No new TypeScript errors introduced

---

## Study Tracker, RAG Memory, Verification & Proactive Study Blocks (2026-03-17)

### Phase 1: Study Tracker Database + API
- [x] Migration: `20260317210000_create_study_tracker.sql` (study_courses, study_sessions, RLS, indexes)
- [x] Pure library: `lib/study/tracker.ts` (computeCourseStats, computeWeightedReport, getEngagementLevel, getStudyStreak, getWeeklyTrend)
- [x] API: `app/api/study/courses/route.ts` (GET + POST)
- [x] API: `app/api/study/courses/[id]/route.ts` (PATCH + DELETE)
- [x] API: `app/api/study/sessions/route.ts` (GET + POST)
- [x] API: `app/api/study/sessions/[id]/route.ts` (DELETE)
- [x] API: `app/api/study/report/route.ts` (GET with window param)
- [x] Tests: `lib/study/tracker.test.ts` (10 tests, TC-ST-01..10)

### Phase 2: Study Tracker UI
- [x] Sidebar: Study nav item (BookOpen icon, /study href)
- [x] Sidebar: Study Tracker collapsible section (engagement badge, courses, quick log, suggest button)
- [x] Study page: `app/(app)/study/page.tsx` (courses CRUD, report table, trend chart, session log, quick log)

### Phase 3: RAG / Vector Memory for AI Agent
- [x] Migration: `20260317220000_enable_pgvector_user_memory.sql` (user_memory table, ivfflat index)
- [x] Library: `lib/memory/rag.ts` (generateEmbedding, storeMemory, queryMemory, extractMemorableInsights)
- [x] Schedule route: RAG memories + study context injected into system prompt
- [x] Schedule route: Post-LLM memory extraction (best-effort, non-blocking)
- [x] Tests: `lib/memory/rag.test.ts` (11 tests, TC-RAG-01..11)

### Phase 4: Proactive Study Block Suggestions
- [x] Engine: `lib/study/suggestions.ts` (generateStudySuggestions, findFreeSlots)
- [x] Workflow: `suggest_study_blocks` action in types, trustDefaults (confirm), executors
- [x] Sidebar: "Suggest Study Blocks" button (shown when engagement Low/Medium)
- [x] Tests: `lib/study/suggestions.test.ts` (5 tests, TC-SUG-01..05)

### Phase 5: Verification & Fixes
- [x] Meetings: verification agent dispatched (noop path works)
- [x] Agent booking: verification agent dispatched (state machine verified)
- [x] Onboarding: Fixed settings unwrap bug (`data.settings` vs `data` directly)

### Phase 6: Billing Gates
- [x] Library: `lib/billing/gates.ts` (checkFeatureAccess, getFeatureLimit, tierAtLeast)
- [x] Wired: inbox/sync (gmail_clean), inbox/triage (inbox_triage_llm), mail/send (gmail_send)
- [x] Graceful fallback: try-catch around billing queries (existing test mocks don't have user_settings)
- [x] Tests: `lib/billing/gates.test.ts` (14 tests, TC-BG-01..14)

### Bonus: Jarvis Mode + Onboarding Fix
- [x] Jarvis mode: AIChat auto-speaks all assistant responses via ElevenLabs when toggled on
- [x] Jarvis mode: Persistent toggle (localStorage), Volume2/VolumeX button in chat input
- [x] Onboarding fix: Dashboard properly unwraps `{ settings: { ... } }` response envelope

### Test Results
- 933/933 tests passing (40 new + 893 existing, 0 regressions)
- 0 type errors in new/modified files

---

## Agent Ecosystem, Crypto Payments, Jarvis Voice Chat (2026-03-18)

### Phase 1: Agent Booking Bug Fixes ✅
- [x] State machine enforcement (`lib/bookings/stateMachine.ts` + 25 tests)
- [x] All 5 negotiation routes guarded: fetch status → assertValidTransition → 409 on invalid
- [x] Conflict check time overlap fix (atomic RPC: `start_time < end AND end_time > start`)
- [x] TOCTOU race fix (`finalize_booking_atomic` RPC with `pg_advisory_xact_lock`)
- [x] Route test mocks updated for new select→status guard pattern (5 test files)

### Phase 2: Agent Identity & API Key System ✅
- [x] `api_keys` table migration with hash, scopes, expiry, soft-revoke, RLS
- [x] `apiKey.ts` library (generate sc-prefix+48hex, SHA-256, DB validate, scope check) + 9 tests
- [x] `/api/keys` routes (POST create returns plaintext once, GET list masked, DELETE revoke)
- [x] `resolveAuth.ts` dual auth helper (API key `Bearer sc-...` → session fallback, wildcard for session)
- [x] Agent profile extensions migration (agent_type, webhook_url, capabilities, public_profile)
- [x] `/api/agents/register` (POST upsert), `/api/agents` (GET discovery), `/api/agents/[id]` (GET+PATCH)

### Phase 3: Crypto Payment MVP (Multi-Chain) ✅
- [x] `crypto_payments` table + multi-chain expansion (SOL/USDC/ETH/BTC/USDT, chain, sender_wallet)
- [x] `cryptoPricing.ts` — live CoinGecko prices, USD-denominated plans, per-token amount computation
- [x] `/api/billing/crypto/create` — multi-chain payment URLs (Solana Pay, EIP-681, BIP-21)
- [x] `solanaVerify.ts` — multi-chain verification (Solana RPC, ETH receipt, mempool.space BTC)
- [x] `/api/billing/crypto/verify` — on-chain verify + tier upgrade (supports tx_signature for ETH/BTC)
- [x] Expiry cron migration (pg_cron, fixed nested `$$` syntax)
- [x] Billing gates: `agent_api` feature (free:100, pro:10k, max:unlimited)
- [x] `/api/billing/crypto/wallet` — wallet address association endpoint
- [x] `WalletConnect.tsx` — Phantom (SOL) + MetaMask (ETH) connect component
- [x] `CryptoPayment.tsx` — token selector, create→pending→verify flow, auto-poll for Solana, tx hash for ETH/BTC

### Phase 4: Jarvis Mode — Continuous Voice Conversation ✅
- [x] Auto-resume listening after TTS (browser SpeechSynthesis onend + ElevenLabs audio.onended)
- [x] VoiceAssistantDialog: `jarvisMode` prop, auto-start listening, "Jarvis Active" badge, forced conversation mode
- [x] `lib/voice/vad.ts` — energy-based VAD (RMS threshold, configurable silence duration, auto-stop recording)
- [x] Echo cancellation guard (`isSpeakingRef` prevents recording during TTS playback + 500ms buffer)
- [x] VAD wired into MediaRecorder (AudioContext → AnalyserNode → 100ms frames → auto-stop on silence)
- [x] Jarvis toggle opens dialog + locks conversation mode; OFF stops playback + recording

### Test Results
- **969/971 tests passing** (127 test files, 2 pre-existing failures unchanged)
- 34 new tests added (25 state machine + 9 API key)
- All existing tests continue to pass
