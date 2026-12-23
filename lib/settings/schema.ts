/**
 * Settings data contract — Zod schemas for the user_settings table.
 *
 * The flat snake_case shape maps 1:1 to DB columns.
 * UserSettings is the canonical type used by GET /api/settings and PATCH /api/settings.
 */

import { z } from 'zod'

const hexColor = z.string().regex(/^#[0-9a-fA-F]{3,8}$/, 'Invalid hex color')

export const userSettingsSchema = z.object({
  /** IANA timezone string, e.g. "America/New_York" */
  timezone: z.string().min(1).max(100),

  /** Which day the calendar week starts on */
  week_start: z.enum(['sunday', 'monday']),

  /** 12h or 24h time display */
  time_format: z.enum(['12', '24']),

  /** Show ISO week numbers in calendar views */
  show_week_numbers: z.boolean(),

  /** Default new-event duration in minutes (5–1440) */
  default_event_duration_minutes: z.number().int().min(5).max(1440),

  /** Default event color (hex) or null */
  default_event_color: hexColor.nullable(),

  /** Reminder offsets in minutes before event start, e.g. [10, 30, 1440] */
  default_reminder_minutes: z.array(z.number().int().min(0).max(43200)),

  /**
   * Apply the default reminder times to events imported from linked calendars
   * (Google, Microsoft, CalDAV, iCal). On by default: the point of connecting a
   * calendar to ScholarCal is that it reminds you, and an off-by-default setting
   * would leave that silently not happening.
   */
  synced_event_reminders: z.boolean(),

  /** Notification channel toggles */
  notify_in_app: z.boolean(),
  notify_email:  z.boolean(),
  notify_sms:    z.boolean(),
  notify_push:   z.boolean(),

  /** Optional phone number for SMS reminders (E.164, e.g. +13055551234) */
  phone_number: z.string().regex(/^\+[1-9]\d{6,14}$/, 'Use E.164 format (+13055551234)').nullable(),

  /** Suppress reminders during this window */
  quiet_hours_enabled: z.boolean(),
  /** HH:MM  (24h) — start of quiet window */
  quiet_hours_start: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM format'),
  /** HH:MM  (24h) — end of quiet window */
  quiet_hours_end: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM format'),

  /**
   * Minutes of breathing room to leave around existing events when the
   * assistant picks a time. Soft: the free-window search pads busy spans by
   * this, so proposed times are never adjacent to something else — but an
   * explicitly requested time is still honoured.
   */
  schedule_over_clashes: z.boolean().optional(),
  buffer_minutes: z.number().int().min(0).max(120),

  /** Local hours bounding the schedulable day (end is exclusive). */
  day_start_hour: z.number().int().min(0).max(23),
  day_end_hour: z.number().int().min(1).max(24),

  /** Cap on hours the assistant will fill in a single day. */
  max_daily_scheduled_hours: z.number().int().min(1).max(24),

  /** Whether calendar providers sync automatically */
  auto_sync_enabled: z.boolean(),

  /** Include public holiday calendar events in unified feed */
  show_public_holidays: z.boolean(),
  /** Google public calendar id used for holidays feed */
  public_holiday_calendar_id: z.string().min(1).max(255),

  /** Public iCal feed token for outbound feed URL */
  feed_token: z.string().uuid().nullable().optional(),

  /** Timestamps for onboarding / tour completion (null = not completed) */
  onboarding_completed_at: z.string().nullable(),
  tour_completed_at: z.string().nullable(),

  /**
   * Highest welcome-guide version this user has finished. Below
   * CURRENT_WELCOME_GUIDE_VERSION means the guide is due — see
   * lib/onboarding/welcomeGuide.ts for why a version and not a timestamp.
   */
  welcome_guide_version: z.number().int().min(0),

  /**
   * Highest mobile-intro version this user has finished.
   *
   * Deliberately separate from welcome_guide_version: the two intros show
   * different things — the app's own tabs, the calendar feed link for Apple
   * Calendar, QR pairing — and above all the app's is where notification
   * permission is asked for. Sharing one flag would mean a web user installing
   * the app is never asked, which is the reason the mobile intro exists.
   * Optional: rows predating the column read as undefined, which counts as due.
   */
  mobile_onboarding_version: z.number().int().min(0).nullable().optional(),

  /**
   * SEC-018 / IOS-028: whether this account's data may go to AI companies, and
   * which disclosure it answered. Null or absent means never asked. Kept out of
   * SETTINGS_DEFAULTS so a database without the columns still creates rows.
   */
  ai_data_consent: z.enum(['granted', 'declined']).optional(),
  ai_data_consent_version: z.number().int().min(1).optional(),

  /**
   * The owner's birthday as YYYY-MM-DD, or null. A year of 0001 means day and
   * month only, so no age is shown. Optional: rows predating the column read as
   * null.
   */
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable().optional(),

  /** Accepted ScholarCal contacts see the birthday on their calendar. */
  share_birthday_with_contacts: z.boolean().optional(),

  /**
   * Whether the calendar moves between periods by scrolling up and down or
   * side to side. Optional: rows that predate the column read as vertical.
   */
  calendar_scroll_direction: z.enum(['vertical', 'horizontal']).optional(),

  /**
   * Bookmark inside the first-run walkthrough, so an OAuth redirect mid-intro
   * returns to the same step. Null = not started. Read defensively by
   * lib/onboarding/walkthrough/WalkthroughProgress.ts.
   */
  walkthrough_progress: z.object({
    current_step_id: z.string().max(64).nullable(),
    completed: z.array(z.string().max(64)).max(50),
    skipped: z.array(z.string().max(64)).max(50),
  }).nullable().optional(),
})

/**
 * Partial version used for PATCH — all ordinary preference fields optional.
 * Phone changes go through /api/settings/phone so they cannot bypass the
 * verification and explicit-consent flow.
 */
export const patchSettingsSchema = userSettingsSchema.omit({ phone_number: true }).partial()

export type UserSettings  = z.infer<typeof userSettingsSchema>
export type PatchSettings = z.infer<typeof patchSettingsSchema>

/** Defaults applied when creating the first user_settings row */
export const SETTINGS_DEFAULTS: UserSettings = {
  timezone:                       'UTC',
  week_start:                     'sunday',
  time_format:                    '12',
  show_week_numbers:              false,
  default_event_duration_minutes: 60,
  default_event_color:            null,
  default_reminder_minutes:       [],
  synced_event_reminders:         true,
  notify_in_app:                  true,
  notify_email:                   false,
  notify_sms:                     false,
  notify_push:                    false,
  phone_number:                   null,
  quiet_hours_enabled:            false,
  quiet_hours_start:              '22:00',
  quiet_hours_end:                '08:00',
  buffer_minutes:                 15,
  day_start_hour:                 9,
  day_end_hour:                   21,
  max_daily_scheduled_hours:      8,
  auto_sync_enabled:              true,
  show_public_holidays:           false,
  public_holiday_calendar_id:     'en.usa#holiday@group.v.calendar.google.com',
  feed_token:                     null,
  onboarding_completed_at:        null,
  tour_completed_at:              null,
  welcome_guide_version:          0,
  mobile_onboarding_version:      0,
  // walkthrough_progress is deliberately absent: these defaults are inserted as
  // a row, and naming a column the database may not have yet would break the
  // first settings load for every new user. The column defaults to NULL.
}
