---
name: scholarcal-messaging
description: Send or schedule email through the ScholarCal owner's connected mail account, including one-shot future sends ("email Joseph at 5pm that the bug fixes shipped"). Use for any ScholarCal email or scheduled-message request.
---

# ScholarCal Messaging

Sends go through the owner's connected Gmail/Outlook account. The owner's
explicit instruction to you is the confirmation — but only for exactly what
they asked. Never widen recipients, change the message's substance, or send
earlier/later than instructed.

## Schedule a one-shot email (agent cron)

Use when the owner wants a message delivered at a specific future time.

MCP tool `schedule_email`, or:

```
POST /api/public/v1/messages/schedule
Authorization: Bearer sc-<api-key>   (scope agent:write)
{
  "to": ["joseph@example.com"],
  "subject": "Bug fixes shipped",
  "body": "Hi Joseph,\n\nI pushed fixes for the bugs from your test run...",
  "send_at": "2026-07-21T21:00:00.000Z",
  "provider": "google"
}
```

- `send_at` is a UTC instant, must be in the future, within one year. Convert
  the owner's local phrase ("tomorrow at 5pm") using their time zone and echo
  the resolved local time back to them before or while scheduling.
- The response's `scheduled_message.automation_id` is the cancellation handle.
  Report it together with the resolved send time.
- Delivery fires within ~5 minutes after `send_at` (scheduled sweep cadence)
  and requires the owner's mail provider to be connected with send permission
  at fire time. If you can, verify the provider is connected before promising.
- Cancel with the MCP tool `cancel_scheduled_email` or
  `DELETE /api/public/v1/messages/schedule?id=<automation_id>`. A message that
  already fired cannot be cancelled — the API will say so.

## Truthfulness rules

- "Scheduled" means the API returned 201 with an `automation_id`. "Sent" means
  a fired run reported success — scheduling alone is not sending.
- If scheduling fails (401/403 scope or plan limits, 400 validation), report
  the reason and what would fix it; never claim the message is queued.
- Write the email body yourself only when asked; show drafts on request.
  Keep the owner's wording where they provided it.
