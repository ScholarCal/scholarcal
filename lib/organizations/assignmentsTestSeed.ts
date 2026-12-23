/**
 * Shared seed for the organization assignment/work tests (test-only).
 *
 * Org A: Ethan (owner), Fran (member), Pat (invited, not accepted).
 * Calendar A belongs to Org A: Ethan owns it, Fran is an editor, Vic is a viewer
 * (Vic is not an organization member). Org B is somebody else's organization.
 */

import { FakeOrgDb } from './assignmentsFakeDb'

export const ids = {
  ethan: '11111111-1111-4111-8111-111111111111',
  fran: '22222222-2222-4222-8222-222222222222',
  pat: '33333333-3333-4333-8333-333333333333',
  vic: '44444444-4444-4444-8444-444444444444',
  olga: '55555555-5555-4555-8555-555555555555',
  orgA: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  orgB: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  calA: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  calPlain: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  calB: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  job: '0a000000-0000-4000-8000-000000000001',
  review: '0a000000-0000-4000-8000-000000000002',
  personal: '0a000000-0000-4000-8000-000000000003',
  plainEvent: '0a000000-0000-4000-8000-000000000004',
  otherOrgEvent: '0a000000-0000-4000-8000-000000000005',
} as const

export function seedOrgDb() {
  const accepted = '2026-12-01T00:00:00.000Z'
  return new FakeOrgDb({
    organization_members: [
      { organization_id: ids.orgA, user_id: ids.ethan, role: 'owner', accepted_at: accepted },
      { organization_id: ids.orgA, user_id: ids.fran, role: 'member', accepted_at: accepted },
      { organization_id: ids.orgA, user_id: ids.pat, role: 'member', accepted_at: null },
      { organization_id: ids.orgB, user_id: ids.olga, role: 'owner', accepted_at: accepted },
    ],
    shared_calendars: [
      { id: ids.calA, owner_id: ids.ethan, organization_id: ids.orgA, name: 'Org A' },
      { id: ids.calPlain, owner_id: ids.ethan, organization_id: null, name: 'Plain shared' },
      { id: ids.calB, owner_id: ids.olga, organization_id: ids.orgB, name: 'Org B' },
    ],
    shared_calendar_members: [
      { calendar_id: ids.calA, user_id: ids.fran, role: 'editor', accepted_at: accepted },
      { calendar_id: ids.calA, user_id: ids.vic, role: 'viewer', accepted_at: accepted },
      { calendar_id: ids.calA, user_id: ids.pat, role: 'editor', accepted_at: null },
    ],
    user_events: [
      { id: ids.job, user_id: ids.ethan, title: 'Codex: billing refactor', start_time: '2026-12-23T14:00:00.000Z', end_time: '2026-12-23T16:00:00.000Z', all_day: false, status: 'confirmed', shared_calendar_id: ids.calA },
      { id: ids.review, user_id: ids.ethan, title: 'Review billing PRs', start_time: '2026-12-23T20:00:00.000Z', end_time: '2026-12-23T21:00:00.000Z', all_day: false, status: 'confirmed', shared_calendar_id: ids.calA },
      { id: ids.personal, user_id: ids.ethan, title: 'Personal job', start_time: '2026-12-24T14:00:00.000Z', end_time: '2026-12-24T15:00:00.000Z', all_day: false, status: 'confirmed', shared_calendar_id: null },
      { id: ids.plainEvent, user_id: ids.ethan, title: 'Plain shared', start_time: '2026-12-24T14:00:00.000Z', end_time: '2026-12-24T15:00:00.000Z', all_day: false, status: 'confirmed', shared_calendar_id: ids.calPlain },
      { id: ids.otherOrgEvent, user_id: ids.olga, title: 'Org B job', start_time: '2026-12-24T14:00:00.000Z', end_time: '2026-12-24T15:00:00.000Z', all_day: false, status: 'confirmed', shared_calendar_id: ids.calB },
    ],
    contacts: [
      { id: 'c1', user_id: ids.ethan, name: 'Fran', email: 'fran@example.com' },
      { id: 'c2', user_id: ids.olga, name: 'Fran (Olga contact)', email: 'fran@example.com' },
    ],
    user_settings: [
      { user_id: ids.fran, timezone: 'America/New_York' },
    ],
    event_assignments: [],
    event_work_items: [],
    notification_queue: [],
  }, [
    { id: ids.ethan, email: 'ethan@example.com', name: 'Ethan' },
    { id: ids.fran, email: 'fran@example.com', name: 'Fran Dumary' },
    { id: ids.pat, email: 'pat@example.com', name: 'Pat' },
    { id: ids.vic, email: 'vic@example.com', name: 'Vic' },
    { id: ids.olga, email: 'olga@example.com', name: 'Olga' },
  ])
}
