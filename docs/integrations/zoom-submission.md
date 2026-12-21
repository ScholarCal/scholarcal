# ScholarCal Zoom integration specification

## Service and base URLs

- Production application and API base URL: `https://scholarcal.com`
- Zoom REST API called by ScholarCal: `https://api.zoom.us/v2`
- Zoom authorization endpoint: `https://zoom.us/oauth/authorize`
- Zoom token endpoint: `https://zoom.us/oauth/token`
- Privacy policy: `https://scholarcal.com/privacy`
- Terms: `https://scholarcal.com/terms`

## Authentication

ScholarCal is a user-managed General App using OAuth 2.0 Authorization Code with a confidential client. The authorization request uses a random, ten-minute, HttpOnly SameSite=Lax state cookie. The callback requires an exact state match and exchanges the code server-side using HTTP Basic client authentication.

Zoom access and refresh tokens are encrypted independently with AES-256-GCM before database storage. `ZOOM_TOKEN_ENCRYPTION_KEY` is held in the deployment secret manager. Access tokens are refreshed server-side before expiry; refresh-token rotation is saved atomically. Tokens never enter browser storage or logs. Disconnect calls Zoom's revoke endpoint and clears local credentials. Deauthorization deletes the connection.

ScholarCal's public API uses `Authorization: Bearer sc-...` API keys. Only SHA-256 hashes are stored, and every public route checks scopes. Browser routes use the authenticated ScholarCal Supabase session. Incoming webhook routes use HMAC signatures over the unmodified request body.

## Architecture

```mermaid
flowchart LR
    U[ScholarCal user] -->|Session-authenticated HTTPS| W[ScholarCal web/API]
    W -->|OAuth authorization code + server token exchange| Z[Zoom OAuth and REST API]
    W -->|AES-256-GCM ciphertext only| D[(Supabase/Postgres)]
    Z -->|Signed deauthorization webhook| W
    W -->|Just-in-time OBF; never stored| R[Trusted recorder / Meetily]
    R -->|HMAC-signed transcript callback| W
    M[Local MCP server] -->|Scoped sc- API key over HTTPS| W
```

All production traffic uses TLS. Zoom client secrets, refresh tokens, encryption keys, webhook secrets, and OBF tokens remain server-side.

## Zoom data and scope use

| Scope | Endpoint | Purpose | Retention |
| --- | --- | --- | --- |
| `user:read:user` | `GET /v2/users/me` | Bind the authorized Zoom user ID/account/email to the ScholarCal user | Until disconnect/deauthorization |
| `meeting:write:meeting` | `POST /v2/users/me/meetings` | Create a scheduled meeting requested by the user | Meeting ID/link remain on the user's ScholarCal event |
| `user:read:token` | `GET /v2/users/{id}/token?type=onbehalf` | Mint an OBF token immediately before an authorized assistant joins | Never persisted |

## ScholarCal endpoints

The machine-readable contract for these routes is [`docs/api/scholarcal-internal-openapi.yaml`](../api/scholarcal-internal-openapi.yaml). The public agent API (`/openapi.yaml`) lives in [`docs/api/scholarcal-openapi.yaml`](../api/scholarcal-openapi.yaml).

- `GET /api/integrations/zoom/oauth/start` — authenticated user begins OAuth.
- `GET /api/integrations/zoom/oauth/callback` — validates state, exchanges code, fetches profile, encrypts tokens.
- `POST /api/integrations/zoom/deauthorization` — Zoom-signed uninstall notification; deletes Zoom credentials.
- `POST /api/meetings/schedule` — session-authenticated creation of Google Meet, Teams, or Zoom meetings and invitations.
- `POST /api/meetings/start` — starts native recording or the optional external assistant. Zoom OBF is minted only for the external assistant path.
- `POST /api/meetings/provider/callback` — recorder transcript/status webhook, signed with `x-meetings-signature`.

## Incoming webhooks

### Zoom deauthorization

URL: `https://scholarcal.com/api/integrations/zoom/deauthorization`

ScholarCal requires `x-zm-request-timestamp` and `x-zm-signature`. It recomputes `v0=HMAC_SHA256(secret, "v0:{timestamp}:{raw_body}")`, uses a timing-safe comparison, rejects timestamps older than five minutes, verifies `client_id`, and deletes the matching integration.

### External recorder / Meetily

URL: `https://scholarcal.com/api/meetings/provider/callback`

The trusted recorder sends `x-meetings-signature: sha256=<hex HMAC>` over the raw JSON body. The callback accepts transcript/status events, binds them to a ScholarCal meeting session, and launches the configured summary/action-item pipeline. Meetily is optional and does not replace native ScholarCal capture.

## External-account meeting assistant

For Meeting SDK assistant mode, ScholarCal fetches a short-lived OBF token immediately before join and sends it only to the trusted recorder. It is not returned to the client or written to meeting metadata. The authorized user must already be present, and the assistant must leave when that user leaves. `ZOOM_MEETING_CAPTURE_MODE=rtms` is reserved for a recorder implementation using Zoom RTMS for persistent media access.

## MCP

`@scholarcal/mcp` is a local stdio MCP server in `mcp-server/`. It is an adapter over ScholarCal's public v1 HTTPS API, not a Zoom-hosted MCP endpoint. It exposes:

- `create_event` → `POST /api/public/v1/events`
- `list_availability` → `GET /api/public/v1/calendar/availability`
- `propose_meeting` → `POST /api/public/v1/agents/negotiate`

The MCP server uses `SCHOLARCAL_API_BASE_URL=https://scholarcal.com` and a scoped `SCHOLARCAL_API_KEY=sc-...`. It does not receive Zoom client credentials, OAuth tokens, OBF tokens, or webhook secrets. Meeting scheduling through MCP should be added only as a public v1 endpoint with explicit scopes and confirmation semantics.

## Deployment secrets

Required server-only variables:

```text
ZOOM_CLIENT_ID
ZOOM_CLIENT_SECRET
ZOOM_REDIRECT_URI=https://scholarcal.com/api/integrations/zoom/oauth/callback
ZOOM_TOKEN_ENCRYPTION_KEY
ZOOM_WEBHOOK_SECRET_TOKEN
ZOOM_MEETING_CAPTURE_MODE=obf
MEETINGS_WEBHOOK_SECRET
```

None may use the `NEXT_PUBLIC_` prefix.

## Manifest and Marketplace fields

Upload [`zoom/manifest.json`](../../zoom/manifest.json). The deauthorization URL, developer contact, privacy/terms/support URLs, Technical Design, Beta Test, Monetization, and Publish information must still be entered in the Marketplace UI because Zoom excludes review/publishing sections from manifests. Download the existing app manifest before upload and compare it: a manifest update replaces the complete app configuration, including unchanged settings.

The manifest enables Meeting SDK for `OTHER_DEVICES` because the OBF assistant path is a Meeting SDK participant. If ScholarCal launches with RTMS-only media access and no Meeting SDK participant, disable this embed feature and remove the OBF scope/use case before review.
