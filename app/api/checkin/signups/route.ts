import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { checkDoorAccess } from "@/lib/doorAccess";
import { sanitizeEmail } from "@/lib/sanitizeEmail";

/**
 * Venue sign-ups on the check-in screen. Door staff find a person who signed
 * up (/join/<eventId>) and mark them as entered.
 *
 * POST { eventId, scanCode? }              → the event's sign-ups
 * POST { eventId, scanCode?, enterEmail }  → mark that sign-up entered
 *
 * Same access as /api/checkin: door-staff access code, or host/admin session.
 */

const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function holdsTicket(eventId: string, email: string) {
  // ilike for case; escape its wildcards (emails can contain "_").
  const { count } = await db.from("tickets")
    .select("id", { count: "exact", head: true })
    .eq("event_id", eventId).in("status", ["valid", "scanned"])
    .ilike("user_email", email.replace(/[\\%_]/g, "\\$&"));
  return (count ?? 0) > 0;
}

type SignupRow ={ name: string; email: string; phone: string | null; created_at: string; entered_at: string | null };

export async function POST(request: Request) {
  let body: { eventId?: unknown; scanCode?: unknown; enterEmail?: unknown };
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const eventId = typeof body.eventId === "string" ? body.eventId : "";
  const scanCode = typeof body.scanCode === "string" ? body.scanCode : "";

  const denied = await checkDoorAccess(db, request, eventId, scanCode);
  if (denied) return NextResponse.json({ error: denied.error }, { status: denied.status });

  if (typeof body.enterEmail === "string") {
    const email = body.enterEmail.toLowerCase();
    // Ticket holders are admitted with their ticket, so attendance counts
    // each person once.
    if (await holdsTicket(eventId, email)) {
      return NextResponse.json({ ok: false, code: "has_ticket", error: "They have a ticket. Scan it, or admit them under Ticket holders." }, { status: 409 });
    }
    // Only flips a row that isn't in yet, so two doors can't both "admit" them.
    const { data: updated, error } = await db
      .from("event_signups")
      .update({ entered_at: new Date().toISOString() })
      .eq("event_id", eventId).eq("email", email).is("entered_at", null)
      .select("entered_at");
    if (error) {
      console.error("[checkin/signups] mark entered failed:", error.message);
      return NextResponse.json({ error: "Couldn't mark them entered. Try again." }, { status: 500 });
    }
    if (updated && updated.length > 0) return NextResponse.json({ ok: true, enteredAt: updated[0].entered_at });

    const { data: row } = await db.from("event_signups")
      .select("entered_at").eq("event_id", eventId).eq("email", email).maybeSingle();
    if (!row) return NextResponse.json({ error: "That person isn't on the sign-up list." }, { status: 404 });
    return NextResponse.json({ ok: false, code: "already_entered", enteredAt: row.entered_at });
  }

  const { data: signups, error } = await fetchAllRows<SignupRow>((from, to) => db
    .from("event_signups")
    .select("name, email, phone, created_at, entered_at")
    .eq("event_id", eventId)
    .order("name")
    .order("id")
    .range(from, to));
  if (error) {
    console.error("[checkin/signups] list failed:", error.message);
    return NextResponse.json({ error: "Couldn't load the sign-up list" }, { status: 500 });
  }

  // Flag people who also hold a ticket: they can be admitted with it instead.
  const { data: tickets } = await fetchAllRows<{ id: string; user_email: string }>((from, to) => db
    .from("tickets")
    .select("id, user_email")
    .eq("event_id", eventId)
    .in("status", ["valid", "scanned"])
    .order("id")
    .range(from, to));
  const ticketEmails = new Set(tickets.map(t => sanitizeEmail(t.user_email || "").toLowerCase()));

  return NextResponse.json({
    signups: signups.map(s => ({ ...s, hasTicket: ticketEmails.has(s.email.toLowerCase()) })),
  });
}
