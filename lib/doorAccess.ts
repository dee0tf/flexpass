import type { SupabaseClient } from "@supabase/supabase-js";
import { constantTimeEqual } from "@/lib/constantTimeEqual";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Who may use an event's check-in screen: door staff holding the event's
 * access code, or a session belonging to the event's host or the FlexPass
 * admin. Returns null when allowed, else the error response to send.
 */
export async function checkDoorAccess(
  db: SupabaseClient,
  request: Request,
  eventId: string,
  scanCode: string
): Promise<{ error: string; status: number } | null> {
  if (!UUID_RE.test(eventId)) return { error: "Event not found", status: 404 };

  const { data: event } = await db.from("events").select("id, user_id").eq("id", eventId).single();
  if (!event) return { error: "Event not found", status: 404 };

  if (scanCode) {
    const { data: row } = await db.from("event_scan_codes").select("scan_code").eq("event_id", eventId).single();
    if (!row?.scan_code || !constantTimeEqual(row.scan_code, scanCode)) {
      return { error: "You don't have access to this event", status: 403 };
    }
    return null;
  }

  const token = request.headers.get("Authorization")?.replace("Bearer ", "");
  if (!token) return { error: "Signed out", status: 401 };
  const { data: { user } } = await db.auth.getUser(token);
  if (!user) return { error: "Signed out", status: 401 };
  const isAdmin = !!process.env.ADMIN_EMAIL && user.email === process.env.ADMIN_EMAIL;
  if (event.user_id !== user.id && !isAdmin) {
    return { error: "You don't have access to this event", status: 403 };
  }
  return null;
}
