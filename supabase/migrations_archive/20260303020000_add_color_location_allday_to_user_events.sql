/*
  # Add missing columns to user_events

  These columns are referenced by commitEvent, unified events API,
  and the schedule route but were never added to the actual schema.
  - color: hex color for calendar rendering
  - location: event location string
  - all_day: marks all-day / multi-day events
*/

ALTER TABLE user_events
  ADD COLUMN IF NOT EXISTS color TEXT,
  ADD COLUMN IF NOT EXISTS location TEXT,
  ADD COLUMN IF NOT EXISTS all_day BOOLEAN NOT NULL DEFAULT FALSE;
