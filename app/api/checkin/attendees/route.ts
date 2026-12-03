import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { constantTimeEqual } from '@/lib/constantTimeEqual';
import { fetchAllRows } from '@/lib/fetchAllRows';

/**
 * The guest list for one event's check-in screen, so door staff can admit
 * someone without a phone by finding their name (the admit itself still goes
 * through POST /api/checkin, which keeps every ticket single-use).
 *
 * Same two ways in as /api/checkin: the event's door-staff access code, or a
 * session belonging to the event's host or the FlexPass admin.
 */

const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AttendeeRow = {
  id: string;
  user_name: string | null;
  user_email: string;
  tier_name: string | null;
  status: string;
  checked_in_at: string | null;
};

export async function POST(request: Request) {
  let body: { eventId?: unknown; scanCode?: unknown };
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  const eventId = typeof body.eventId === 'string' ? body.eventId : '';
  const scanCode = typeof body.scanCode === 'string' ? body.scanCode : '';
  if (!UUID_RE.test(eventId)) return NextResponse.json({ error: 'Event not found' }, { status: 404 });

  const { data: event } = await db.from('events').select('id, user_id').eq('id', eventId).single();
  if (!event) return NextResponse.json({ error: 'Event not found' }, { status: 404 });

  if (scanCode) {
    const { data: row } = await db.from('event_scan_codes').select('scan_code').eq('event_id', eventId).single();
    if (!row?.scan_code || !constantTimeEqual(row.scan_code, scanCode)) {
      return NextResponse.json({ error: "You don't have access to this event" }, { status: 403 });
    }
  } else {
    const token = request.headers.get('Authorization')?.replace('Bearer ', '');
    if (!token) return NextResponse.json({ error: 'Signed out' }, { status: 401 });
    const { data: { user } } = await db.auth.getUser(token);
    if (!user) return NextResponse.json({ error: 'Signed out' }, { status: 401 });
    const isAdmin = !!process.env.ADMIN_EMAIL && user.email === process.env.ADMIN_EMAIL;
    if (event.user_id !== user.id && !isAdmin) {
      return NextResponse.json({ error: "You don't have access to this event" }, { status: 403 });
    }
  }

  const { data, error } = await fetchAllRows<AttendeeRow>((from, to) => db
    .from('tickets')
    .select('id, user_name, user_email, tier_name, status, checked_in_at')
    .eq('event_id', eventId)
    .in('status', ['valid', 'scanned'])
    .order('id')
    .range(from, to));
  if (error) return NextResponse.json({ error: "Couldn't load the guest list" }, { status: 500 });

  return NextResponse.json({ attendees: data });
}
