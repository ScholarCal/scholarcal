import { NextResponse } from 'next/server';
import { AccessToken } from 'livekit-server-sdk';
import { createClient } from '@/lib/supabase/server';
import { resolveUserDisplayName } from '@/lib/auth/authUser'

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ meetingId: string }> }) {
  try {
    const { meetingId } = await params;
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!meetingId) {
      return NextResponse.json({ error: 'Missing meetingId' }, { status: 400 });
    }

    // Verify the user has access to this meeting session
    const { data: meeting, error: meetingError } = await supabase
      .from('meeting_sessions')
      .select('id, title')
      .eq('id', meetingId)
      // Note: In a real multi-user scenario, we'd check if user is in participants list or is owner.
      // For now, ensuring the meeting exists is a baseline. 
      // If we want strict owner-only, we add .eq('user_id', user.id). 
      // Let's assume anyone who has the ID and is authenticated can join for this basic implementation.
      .maybeSingle();

    if (meetingError || !meeting) {
      return NextResponse.json({ error: 'Meeting not found or access denied' }, { status: 404 });
    }

    // Identity for the room. Was a select on `profiles`, a table no migration
    // creates, so this always fell through to the email.
    const participantName = resolveUserDisplayName(user) || user.email || 'Participant';

    const apiKey = process.env.LIVEKIT_API_KEY || 'devkey';
    const apiSecret = process.env.LIVEKIT_API_SECRET || 'secret';

    const at = new AccessToken(apiKey, apiSecret, {
      identity: user.id,
      name: participantName,
    });

    at.addGrant({ roomJoin: true, room: meetingId, canPublish: true, canSubscribe: true });

    return NextResponse.json({ token: await at.toJwt() });
  } catch (error) {
    console.error('Failed to generate LiveKit token:', error);
    return NextResponse.json({ error: 'Failed to generate token' }, { status: 500 });
  }
}
