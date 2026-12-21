/*
  # Record how loud the captured audio actually was

  Three separate investigations into "the recording produced no transcript" all
  stalled at the same question: was the microphone capturing silence, or was
  nobody speaking? Nothing recorded the answer.

  `verified_duration_seconds` proves a chunk held audio; it says nothing about
  whether that audio had any sound in it. A microphone that macOS has not granted
  the browser access to still yields a valid, correctly-timed, entirely silent
  stream — indistinguishable, from the server, from a quiet room.

  The browser already measures input level every 500ms to decide whether a chunk
  is worth uploading. It simply threw the number away. Keeping the peak makes the
  distinction a query instead of a guess.

  Nullable because chunks uploaded by older clients, and by the extension and
  provider bridges, will not send it.
*/

ALTER TABLE public.meeting_audio_segment_jobs
  ADD COLUMN IF NOT EXISTS peak_input_level smallint,
  ADD COLUMN IF NOT EXISTS audio_bytes integer;

COMMENT ON COLUMN public.meeting_audio_segment_jobs.peak_input_level IS
  'Loudest 500ms sample observed while this chunk recorded, 0-255 from the Web Audio analyser. 0 means the microphone produced silence; NULL means the client did not report it.';

COMMENT ON COLUMN public.meeting_audio_segment_jobs.audio_bytes IS
  'Encoded size of the uploaded chunk. Near-silent audio compresses to very little, so this corroborates peak_input_level.';
