# ESP32 hardware devices v1

An owner pairs a board, then sends individual light and speaker commands or attaches actions to calendar events. Hardware has no access to calendars, agent messages or owner credentials.

## Architecture decision

Keep hardware separate from companion machines. A single-use pairing code exchanges a short-lived secret for an opaque device bearer token. Only the server handles hashes. Database transactions serialize claims, rate limits, delivery and results across stateless HTTP workers. Delivery is at most once. A lost poll response leaves a delivered command without a result. Owners must check the result before assuming a physical effect.

Use the same persisted user_events occurrences as reminder scheduling. A database trigger follows writes from both calendar adapters, including bulk cancellation, in the event transaction. There is no independent recurrence expansion or requirement to enable notifications. A series attachment covers the root and its children. An attachment to a child covers only that occurrence.

## Requirements

Owner paths are relative to `/api/public/v1/hardware`. Board paths are relative to `/api/hardware/v1`. All payloads are JSON over HTTPS.

| ID | Contract |
|---|---|
| HWD-001 | Enable RLS for hardware_devices, hardware_commands and hardware_event_actions. Only owners may read their own rows and only server code may write. Hide credential hashes. Require a verified session or an API key with agent:read for GET and agent:write for mutations. Scope all owner operations to the authenticated user. |
| HWD-002 | POST /devices with name and a nonempty subset of light and speaker returns {device, pairing_code} for kind esp32. Reveal the random eight-character code once, store its hash for 15 minutes. GET /devices returns {devices} with capabilities, firmware, last_state and online when seen within 60 seconds. DELETE /devices/{id} revokes access and cancels queued work. |
| HWD-003 | POST /claim with {pairing_code, hardware_id, firmware, capabilities} consumes a valid code once and returns {device_id, device_token}. The board must support the selected capabilities. Store only a token hash. After five failed attempts per IP in ten minutes return 429. |
| HWD-004 | POST /devices/{id}/commands with {action, params, run_at?, idempotency_key} returns {command}. Default to now, expire ten minutes after run_at, deduplicate by owner and key. Derive source from authentication (app or connected_agent). Limit submissions including attachments to 60 per owner per rolling minute. GET /commands/{id} returns {command} with status and result. |
| HWD-005 | Reject unsupported actions with 400 UNSUPPORTED_ACTION, malformed params with 400 and missing capabilities with 409. Only allow light.set {on:boolean, brightness?:0..255, color?:#rrggbb}, light.blink {times:1..20, interval_ms:100..2000}, speaker.tone {freq_hz:50..8000, duration_ms:20..5000}, speaker.chime {pattern:reminder/success/alert}. Numeric fields are integers. |
| HWD-006 | GET /poll with Authorization Bearer device_token updates last_seen_at and returns {server_time, poll_after_ms:3000, commands:[{id, action, params}]}. Atomically expire stale queued commands, deliver only this board's due commands, oldest first, up to five. Mark them delivered. Allow one poll per second per board, else 429 with Retry-After. |
| HWD-007 | POST /commands/{id}/result with the same bearer accepts {status:done/failed, error?, state?} once for this board's delivered command. Store the result, update last_state when supplied and return {ok:true}. |
| HWD-008 | POST /event-actions with {event_id, device_id, action, params, offset_minutes?} returns {event_action}. Require ownership of both. Offset is an integer from -1440 through 1440, default zero. Queue one calendar command per upcoming occurrence per binding at start plus offset. Insertions and moves reschedule queued work. Cancellation, completion, removal and DELETE /event-actions/{id} cancel outstanding work without replaying delivered commands. |
| HWD-009 | Publish list_hardware_devices, send_hardware_command, attach_hardware_action_to_event and get_hardware_command through the shared MCP registry, preserving HTTP scopes and validation. Document the routes and tools in OpenAPI and the public skill. |
