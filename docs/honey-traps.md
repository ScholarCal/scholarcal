# Watch-only Honey Traps

Leave both settings unset until the privacy wording is approved. To enable observation, use the ScholarCal site's UUID in `XYNPRIZE_FORM_SITE_ID` and its server secret in `XYNPRIZE_FORM_SECRET`. Both are server settings. The UUID is not the public embed key. Set them together at build and runtime because marketing pages can be prerendered. Removing either at runtime stops verification. Rebuild to remove the field from cached pages.

The browser requests a fresh SDK token from the same origin at `/api/form-token`. The response is private and uncached. A submission never waits for a token. The hidden, inert text input uses a neutral name, disables autocomplete and asks password managers to ignore it. The browser sends only an empty/filled bit and the token in separate headers. This keeps JSON schemas, multipart size checks and stored submissions unchanged.

After validation, Next.js schedules verification after the response. The SDK has an 800 ms timeout. No code acts on a verdict. Errors, missing tokens and failed scheduling cannot reject a submission. Delivery is best effort. A missing token may be reported even when the browser simply submitted early.

The server sends the bit as an empty string or 1, the token if well formed, a fixed route label, IP and up to 256 characters of user agent. It omits user agents containing @ or %40. Only use behind a proxy that overwrites x-real-ip. Missing or invalid IPs skip observation. Never forward a full URL, booking slug, cookie, ticket, attachment, user-entered field or raw trap value.

The vendored TypeScript SDK in `lib/honeyTraps/sdk.ts` matches `ethanrxla/xynprize` at `apps/web/public/honey-traps/xynprize-honey-traps.ts`, Git blob `fca1bb70fb365471ab19fcd584e6e7adca57bd82`.

## Public form inventory

| Entry point | Destination | Coverage |
| --- | --- | --- |
| Contact on /about, /contact, /product, /pricing and /enterprise | /api/contact | Observed as /contact |
| Enterprise call request | /api/enterprise/book | Observed as /enterprise |
| Guest booking on /book/[slug] | /api/book/[slug] | Observed as /book. The pre-existing website check remains independent and unchanged. |
| /help bug reports, suggestions and replies | /api/support | Anonymous writes only, labeled /help. Reads, staff tools and signed-in settings are excluded. |
| Marketing chat, including optional support email and starter buttons | /api/chat/public | Anonymous messages only, labeled /chat. No polling or reads. |
| Sign-in and first-time sign-up | Supabase Auth signInWithOAuth for Google, Microsoft, Apple or GitHub | Direct provider flow. No separate local credential form. Checking it would require changing authentication. |
| Wallet sign-in and desktop wallet handoff | /api/auth/crypto and Supabase verifyOtp | Authentication only. Unchanged. |
| Pricing, early supporter and chat checkout actions | /api/billing/checkout and checkout cancellation | Billing only. The legacy crypto checkout redirects to pricing. Unchanged. |
| Invitation, calendar join, organization response and shared event actions | /api/invitations/respond, /api/calendars/[token]/join or decline, /api/organizations/respond, /api/shared-event/[token] | Token-bound actions, outside public intake. Pair links have no public form. |
| Lesson search, playback and appearance controls | Browser state | No form POST. |

The worker endpoint /api/public/v1/support requires credentials and is outside browser support.

## Local verification

Run Vitest on lib/honeyTraps/watch.test.ts, lib/support/flow.test.ts and lib/marketing/routes.test.ts with mocked services. For a browser check, mount ContactForm and FeedbackBox inside FormWatchProvider with enabled false and true. Intercept every request locally. Simulate a guest read and a token response. Use Chrome DevTools Autofill with synthetic contact data, tab through the form and check that entry_marker stays blank and cannot receive focus. Set it programmatically and submit. Assert the marker header is 1 and the raw value is absent from the body. With observation off, expect no field, token request or marker headers.

## DECISION NEEDED

Add a privacy sentence before enabling. Suggested wording is “We use Xynprize to detect automated submissions on public forms. It receives your IP address, browser user agent, a general form path, a temporary token and whether a hidden field was filled.” Confirm retention and provider terms before rollout.
