import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { sanitizeEmail } from "@/lib/sanitizeEmail";
import { UUID_RE } from "@/lib/doorAccess";

/**
 * For the host's My Events cards: per event, how many venue sign-ups were let
 * in at the door. Sign-ups who also hold a ticket are left out, since they
 * are counted as ticket check-ins.
 *
 * POST { eventIds: string[] } with the host's session → { counts: { [eventId]: n } }
 */

const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(request: Request) {
  const token = request.headers.get("Authorization")?.replace("Bearer ", "");
  if (!token) return NextResponse.json({ error: "Signed out" }, { status: 401 });
  const { data: { user } } = await db.auth.getUser(token);
  if (!user) return NextResponse.json({ error: "Signed out" }, { status: 401 });

  let body: { eventIds?: unknown };
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const requested = Array.isArray(body.eventIds)
    ? body.eventIds.filter((id): id is string => typeof id === "string" && UUID_RE.test(id)).slice(0, 500)
    : [];
  if (requested.length === 0) return NextResponse.json({ counts: {} });

  const { data: owned } = await db.from("events").select("id").eq("user_id", user.id).in("id", requested);
  const eventIds = (owned || []).map(e => e.id);
  if (eventIds.length === 0) return NextResponse.json({ counts: {} });

  const [{ data: entered, error }, { data: tickets }] = await Promise.all([
    fetchAllRows<{ event_id: string; email: string }>((from, to) => db
      .from("event_signups").select("event_id, email")
      .in("event_id", eventIds).not("entered_at", "is", null)
      .order("id").range(from, to)),
    fetchAllRows<{ event_id: string; user_email: string }>((from, to) => db
      .from("tickets").select("event_id, user_email")
      .in("event_id", eventIds).in("status", ["valid", "scanned"])
      .order("id").range(from, to)),
  ]);
  if (error) return NextResponse.json({ error: "Couldn't load sign-up attendance" }, { status: 500 });

  const holders = new Set(tickets.map(t => `${t.event_id}|${sanitizeEmail(t.user_email || "").toLowerCase()}`));
  const counts: Record<string, number> = {};
  for (const s of entered) {
    if (holders.has(`${s.event_id}|${s.email.toLowerCase()}`)) continue;
    counts[s.event_id] = (counts[s.event_id] ?? 0) + 1;
  }
  return NextResponse.json({ counts });
}
