import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
);

const TWILIO_ACCOUNT_SID = Deno.env.get('TWILIO_ACCOUNT_SID');
const TWILIO_AUTH_TOKEN = Deno.env.get('TWILIO_AUTH_TOKEN');
const TWILIO_PHONE_NUMBER = Deno.env.get('TWILIO_PHONE_NUMBER');

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

// ── Preserved helpers (unchanged) ────────────────────────────────────────────

async function sendSMS(to: string, body: string): Promise<boolean> {
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_PHONE_NUMBER) {
    console.error('Missing Twilio configuration');
    return false;
  }

  try {
    const auth = btoa(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`);

    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          To: to,
          From: TWILIO_PHONE_NUMBER,
          Body: body,
        }),
      }
    );

    if (!response.ok) {
      const error = await response.text();
      console.error('Twilio API error:', error);
      return false;
    }

    const result = await response.json();
    console.log('SMS sent successfully:', result.sid);
    return true;
  } catch (error) {
    console.error('Error sending SMS:', error);
    return false;
  }
}

function formatEventTime(startTime: string): string {
  const date = new Date(startTime);
  return date.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

// ── Types ─────────────────────────────────────────────────────────────────────

type ReminderOffset = { offset_minutes: number };
type RemindedAt = Record<string, string>; // offset_minutes.toString() → ISO sent timestamp

type EventRow = {
  id: string;
  title: string;
  start_time: string;
  location: string | null;
  user_id: string;
  reminder_schedule: ReminderOffset[];
  reminded_at: RemindedAt;
};

type UserSettingsRow = {
  user_id: string;
  phone_number: string | null;
  sms_enabled: boolean;
};

// ── Main handler ──────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  try {
    const now = new Date();
    const sevenDaysOut = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    console.log(`Running reminder check at ${now.toISOString()}`);

    // 1. Fetch confirmed events in the next 7-day window
    //    (7 days covers all default 24h offsets with headroom for longer offsets)
    const { data: events, error: eventsError } = await supabase
      .from('user_events')
      .select('id, title, start_time, user_id, reminder_schedule, reminded_at')
      .eq('status', 'confirmed')
      .gte('start_time', now.toISOString())
      .lte('start_time', sevenDaysOut.toISOString());

    if (eventsError) {
      console.error('Error fetching events:', eventsError);
      return new Response(
        JSON.stringify({ error: 'Failed to fetch events' }),
        { status: 500, headers: corsHeaders }
      );
    }

    if (!events || events.length === 0) {
      console.log('No confirmed events in window');
      return new Response(
        JSON.stringify({ processed: 0, sent: 0, skipped: 0 }),
        { status: 200, headers: corsHeaders }
      );
    }

    const typedEvents = events as EventRow[];

    // 2. Batch-fetch user settings for all relevant users
    const userIds = [...new Set(typedEvents.map((e) => e.user_id))];

    const { data: settingsRows } = await supabase
      .from('user_settings')
      .select('user_id, phone_number, sms_enabled')
      .in('user_id', userIds);

    const settingsMap = new Map<string, UserSettingsRow>(
      (settingsRows ?? []).map((s: UserSettingsRow) => [s.user_id, s])
    );

    // 3. Process each event × each reminder offset
    let processed = 0;
    let sent = 0;
    let skipped = 0;

    for (const event of typedEvents) {
      processed++;

      const settings = settingsMap.get(event.user_id);

      // No phone or SMS disabled → skip silently
      if (!settings?.sms_enabled || !settings?.phone_number) {
        skipped++;
        console.log(`Skipping event ${event.id} — no SMS settings for user`);
        continue;
      }

      const eventStart = new Date(event.start_time);
      const remindedAt: RemindedAt = event.reminded_at ?? {};
      let updatedRemindedAt = { ...remindedAt };
      let anyNewSends = false;

      for (const entry of event.reminder_schedule ?? []) {
        const offsetKey = String(entry.offset_minutes);

        // Dedup guard — skip if this offset has already fired
        if (updatedRemindedAt[offsetKey]) {
          console.log(`Reminder ${offsetKey}m for event ${event.id} already sent`);
          continue;
        }

        // Check whether it is time to fire this reminder
        const fireAt = new Date(eventStart.getTime() - entry.offset_minutes * 60 * 1000);
        if (now < fireAt) {
          // Not yet time — skip
          continue;
        }

        // Fire the reminder
        const message =
          `📅 Reminder: "${event.title}" starts ${formatEventTime(event.start_time)}` +
          (event.location ? ` at ${event.location}` : '');

        const success = await sendSMS(settings.phone_number, message);

        if (success) {
          updatedRemindedAt[offsetKey] = now.toISOString();
          anyNewSends = true;
          sent++;
          console.log(`Sent ${offsetKey}m reminder for event ${event.id}`);
        } else {
          // Do not mark as sent — will retry on next cron run
          console.error(`Failed to send ${offsetKey}m reminder for event ${event.id}`);
        }
      }

      // Persist reminded_at update only if something new was sent
      if (anyNewSends) {
        const { error: updateError } = await supabase
          .from('user_events')
          .update({ reminded_at: updatedRemindedAt })
          .eq('id', event.id);

        if (updateError) {
          console.error(`Failed to update reminded_at for event ${event.id}:`, updateError);
        }
      }
    }

    console.log(`Done: processed=${processed} sent=${sent} skipped=${skipped}`);

    return new Response(
      JSON.stringify({ processed, sent, skipped }),
      { status: 200, headers: corsHeaders }
    );

  } catch (error) {
    console.error('Error in send-sms-reminders:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: corsHeaders }
    );
  }
});
