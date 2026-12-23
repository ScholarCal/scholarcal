# Organizations v1

An organization is a named group of ScholarCal users (for example Ethan and Fran) that shares calendars, assigned work, notes and meetings. Every member keeps their own personal calendar; the organization adds a shared layer on top of it.

The first scenario this module must serve end to end:

1. The owner (or the owner's agent, through MCP/REST) schedules an agent job on the organization's calendar.
2. The same request assigns Fran a review of that job, with a description, booked on the organization calendar.
3. When the agent finishes, it marks the job done and attaches its PR links. Fran is notified (in-app and push) that the review is ready, with the links.
4. Fran moves the review whenever she likes. The person who assigned it gets an in-app notice.
5. Fran writes her writeup as a note linked to that job. The note is tagged with the organization, so every member can read it and filter notes by organization.

## Decisions

| # | Decision | Source |
|---|---|---|
| D1 | Organizations are a first-class object (name, members, roles), not just a shared calendar. An organization owns zero or more shared calendars. | Ethan, Dec 22 |
| D2 | People can be assigned to calendar events, with a role and a description. | Ethan, Dec 22 |
| D3 | An event can carry work status: an agent (or person) marks it done and hands over PR/result links. | Ethan, Dec 22 |
| D4 | Notes can be shared with individual ScholarCal users, and notes and meetings can carry an organization tag so they are filterable and visible to that organization. | Ethan, Dec 22 |
| D5 | The assigned reviewer is notified. | Ethan, Dec 22 |
| D6 | A review assignment can wait on another event's work. It is booked up front; when the work is marked done the reviewer gets a "ready for review" notice carrying the links. | Recommended default, not yet confirmed by Ethan |
| D7 | Calendar editors and owners may move organization events. When someone other than the assigner moves an assigned event, the assigner gets an in-app notice only (no push, no email). | Recommended default, not yet confirmed by Ethan |
| D8 | Organization-tagged notes are readable by every accepted member and editable only by their author. A per-user share grants read (or edit, when chosen). | Recommended default, not yet confirmed by Ethan |
| D9 | Superseded by D12 and D13. | Ethan, Dec 23 |
| D10 | Shared and organization notes appear in the reader's knowledge search, /ask and related. Each note is indexed once under its author; access (a share, or accepted membership of the note's organization) is checked at query time, so revoking a share or leaving the organization hides the note at once. Hits name the author. The author's meetings, transcripts, mail and events never appear for anyone else. | Ethan, Dec 22 (replaces "search stays per author") |
| D11 | A note can be shared with several people in one action (saved contacts picked together, plus typed emails, up to 50). Each person gets their own result; one unknown name does not stop the rest. | Ethan, Dec 22 ("i should be able to select multiple contacts to send note to") |
| D12 | Invite anyone by email. Existing users get an Accept link. New users sign up with any method using that same address and accept on return. | Ethan, Dec 23 |
| D13 | Always send transactional invitation email regardless of preferences. Existing accounts also get in-app and push notices. | Ethan, Dec 23 |
| D14 | Owner, Admin, Member and Read-only (`viewer`). Read-only members see calendars and tagged notes, can be assigned and can update their own assignment status. They cannot create, edit, move or delete events, assign people or set work status. Their calendar role is viewer. Other members retain editor or owner access. | Ethan, Dec 23 |
| D15 | Invitations expire after seven days. Owners and admins see pending and expired invitations in Settings → Organizations. Resend emails a fresh link valid for seven days and invalidates the previous link. Revoke invalidates the invitation. | Ethan, Dec 23 |

## Requirements

| ID | Contract |
|---|---|
| ORG-001 | Tables `organizations`, `organization_members`, `event_assignments`, `event_work_items` and `note_shares` exist with RLS enabled. Members read their organization, its members and its assignments; only server code writes. `shared_calendars.organization_id`, `notes.organization_id`, `notes.linked_event_id` and `meeting_sessions.organization_id` are nullable and additive. |
| ORG-002 | A signed-in user (or an `agent:write` key) creates an organization and becomes its `owner`. Roles and invitations follow D12–D15. Owners and admins remove members; the last owner cannot leave. |
| ORG-003 | Creating a shared calendar with an `organization_id` (or attaching an existing calendar the caller owns) makes it an organization calendar. Calendar access follows D14 on accept, role change, removal and attach. Owners and admins of the organization are the calendar's managers. |
| ORG-004 | `POST/GET/DELETE` assignments on an event: `{assignee (user id, email or contact name), role: reviewer/worker/attendee, instructions ≤ 4000 chars, depends_on_event_id?}`. Only editors of an organization calendar event may assign, and only to accepted members of that organization. The assignee gets an in-app notice and push with the event title, time and instructions. |
| ORG-005 | An event's work item records `status` (scheduled, in_progress, done, failed), a summary and up to 20 http(s) links (e.g. PRs). Editors (people or agents through their key) set it with `POST .../work`. Marking it `done` sets every assignment that depends on the event to `ready` and notifies each assignee ("ready for review") with the links. Re-sending the same status is idempotent and notifies nobody twice. |
| ORG-006 | When an assigned event is moved by anyone other than its assigner, the assigner gets one in-app notice naming who moved it and the new time (D7). No push, email or SMS. |
| ORG-007 | A note owner shares a note with ScholarCal users (view or edit) or tags it with an organization they belong to. One share request takes up to 50 recipients (user id, email or saved contact name); each gets its own result (`shared`, `updated`, `already_shared`, `not_found`, `ambiguous`, `self`), sharing is idempotent per (note, recipient), and each new recipient is notified once, in-app and by push only (D11). Shared users and organization members read it; `edit` shares and the author update it (`edit` shares: title and text only, under the note's version check); only the author deletes, retags or unshares. Shared notes list under "Shared with me" with an author badge and can be filtered by organization. Shared and organization notes appear in the reader's knowledge search, /ask and related, checked at query time and labelled with the author (D10). |
| ORG-008 | Meetings can be tagged with an organization the owner belongs to; meeting lists filter by organization. Tagging changes no sharing of transcripts unless the meeting's note is shared (ORG-007). |
| ORG-009 | A writeup note can be linked to an event (`linked_event_id`). The event detail shows its linked notes that the viewer can read; the assignee sees a "Write up" action that creates a note linked to the event and tagged with the event's organization. |
| ORG-010 | Public REST under `/api/public/v1` and MCP tools: `list_organizations`, `create_organization`, `invite_organization_member`, `assign_event`, `list_assignments`, `set_event_work_status`, `share_note`. Each keeps the HTTP scopes, filters every query by the caller, and is documented in OpenAPI and `/skill.md`. |
| ORG-011 | Web UI: Settings → Organizations (create, invite, roles, calendars), assignees and work status with links on the event detail, an "Assigned to me" list, organization filters on Notes and Meetings, and a share dialog on notes. |
| ORG-012 | Invite by email, contact or user ID. Only a matching signed-in email may accept or decline. Signup returns to the invitation. |
| ORG-013 | Send required email directly through Resend. Existing users also receive in-app and push notices. Repeating an open invitation updates its role without another email. |
| ORG-014 | Enforce D14 on calendar sync, events, assignments and work. Tagged meetings stay listed only for their owner (unchanged from ORG-008). |
| ORG-015 | Expire after seven days and show sent and expiry dates in Settings. Managers may rotate the token with Resend or revoke it. Only owners manage owner invitations. |
| ORG-016 | Store only token hashes. Allow member reads and server writes. Limit each organization to 50 send attempts per rolling day and one per address per ten minutes except explicit Resend. |

## Implementation notes (assignments and work)

- Assignment and "ready for review" notices are queued in-app and push only (`lib/organizations/assignmentsNotify.ts` drops any other channel). Assigning yourself sends no notice.
- Notice idempotency keys: `event-assignment:<assignment id>:<instructions hash>:<channel>`, `work-ready:<assignment id>:<channel>`, `assignment-moved:<event id>:v<version>:<assigner>:in_app`.
- ORG-006 move notices fire from the session event PATCH (`app/api/events/route.ts`), which covers web drag/drop, the web and iOS editors, and the public `PATCH /api/public/v1/events/{eventId}` (agents, MCP `update_event`) because it delegates there. Not wired yet: assistant schedule/confirm moves through `lib/scheduling/commitEvent.ts`, A2A paired moves (`lib/a2a/pairedMove.ts`, `apply_paired_move`), needs-review resolve (`app/api/unified/needs-review/resolve`), coordinated invitations (`lib/invitations/coordinatedInvitation.ts`), study-task block scheduling (`lib/tasks/schedule.ts`) and inbound Google/Microsoft/iCal sync.
| ORG-011 | Web UI: Settings → Organizations (create, invite — the invite box suggests your saved contacts in alphabetical order as you type, matching the start of a name word or the email, and skips current members (Ethan, Dec 23) — roles, calendars: attach one you own or create a new organization calendar with a name and color right there (Ethan, Dec 23)), assignees and work status with links on the event detail, an "Assigned to me" list, organization filters on Notes and Meetings, and a share dialog on notes. |
