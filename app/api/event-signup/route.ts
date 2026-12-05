import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { sanitizeEmail, isDeliverableEmail } from "@/lib/sanitizeEmail";
import { allowRequest, clientIp } from "@/lib/rateLimit";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { sendEmail } from "@/lib/email";
import { welcomeEmailHtml, WELCOME_SUBJECT } from "@/lib/welcomeEmail";
import { isGuestType, GUEST_TYPE_OTHER_MAX } from "@/lib/guestType";

/**
 * Venue sign-ups: people at an event scan a QR poster and leave their
 * details (/join/<eventId>).
 *  - POST (public): save name, email, optional phone for the event; also
 *    join the FlexPass mailing list (welcome email on first join).
 *  - GET (host or admin): list the event's sign-ups.
 */

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// Per IP, per event. Deliberately high: Nigerian mobile carriers put many
// phones behind one public IP (carrier-grade NAT), so a crowd at the venue
// entrance can look like a single client. Still stops a script flooding it.
const SIGNUP_RATE_LIMIT = { limit: 150, windowSeconds: 600 };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Keeps +, digits; accepts 7–15 digits (covers 080… and +234…). Empty → null. */
function cleanPhone(raw: unknown): { phone: string | null; ok: boolean } {
  if (raw == null || String(raw).trim() === "") return { phone: null, ok: true };
  const s = String(raw).normalize("NFKC").trim();
  const phone = (s.startsWith("+") ? "+" : "") + s.replace(/\D/g, "");
  const digits = phone.replace(/\D/g, "").length;
  return { phone, ok: digits >= 7 && digits <= 15 };
}

export async function POST(request: Request) {
  let body: { eventId?: unknown; name?: unknown; email?: unknown; phone?: unknown; adult?: unknown; guestType?: unknown; guestTypeOther?: unknown };
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const eventId = typeof body.eventId === "string" ? body.eventId : "";
  const name = typeof body.name === "string" ? body.name.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
  const email = typeof body.email === "string" ? sanitizeEmail(body.email).toLowerCase() : "";
  const { phone, ok: phoneOk } = cleanPhone(body.phone);
  const guestType = isGuestType(body.guestType) ? body.guestType : null;
  const guestTypeOther = guestType === "other" && typeof body.guestTypeOther === "string"
    ? body.guestTypeOther.normalize("NFKC").replace(/\s+/g, " ").trim()
    : "";

  if (!UUID_RE.test(eventId)) return NextResponse.json({ error: "Event not found" }, { status: 404 });
  if (!name || name.length > 100) return NextResponse.json({ error: "Please enter your name." }, { status: 400 });
  if (!isDeliverableEmail(email)) {
    const fancy = /[^\x00-\x7F]/.test(email);
    return NextResponse.json({
      error: fancy
        ? "Please type your email in plain letters (a–z, 0–9). Special fonts or symbols can't receive emails."
        : "Please enter a valid email address.",
    }, { status: 400 });
  }
  if (!phoneOk) return NextResponse.json({ error: "Please enter a valid phone number, or leave it empty." }, { status: 400 });
  if (!guestType) return NextResponse.json({ error: "Please choose Student, Volunteer or Other." }, { status: 400 });
  if (guestType === "other" && (!guestTypeOther || guestTypeOther.length > GUEST_TYPE_OTHER_MAX)) {
    return NextResponse.json({ error: "Please tell us what you're here as (e.g. Parent, Teacher, Vendor)." }, { status: 400 });
  }
  // Children's data needs a parent's consent under the NDPA, so this list is
  // adults only; students' details go through their teacher instead.
  if (body.adult !== true) {
    return NextResponse.json({ error: "Sign-ups are for people 18 or older. If you're under 18, ask your teacher or a parent to sign up instead." }, { status: 400 });
  }

  if (!(await allowRequest(supabase, `event-signup:${eventId}:${clientIp(request)}`, SIGNUP_RATE_LIMIT))) {
    return NextResponse.json({ error: "Too many sign-ups from your network — please wait a few minutes and try again." }, { status: 429 });
  }

  const { data: event } = await supabase.from("events").select("id").eq("id", eventId).single();
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  // Signing up again at the same event updates their details, not a duplicate.
  const { data: existing } = await supabase
    .from("event_signups").select("id").eq("event_id", eventId).eq("email", email).maybeSingle();
  // Leave phone out when blank so a repeat sign-up doesn't erase a number
  // they gave the first time.
  const { error: saveError } = await supabase
    .from("event_signups")
    .upsert({
      event_id: eventId, name, email, ...(phone ? { phone } : {}),
      guest_type: guestType, guest_type_other: guestType === "other" ? guestTypeOther : null,
    }, { onConflict: "event_id,email" });
  if (saveError) {
    console.error("[event-signup] save failed:", saveError.message);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }

  // Join the FlexPass mailing list; welcome email only the first time.
  const { error: subError } = await supabase.from("newsletter_subscribers").insert({ email });
  if (!subError) {
    const { error: mailError } = await sendEmail({
      from: "FlexPass <hello@flexpasshq.com>",
      to: [email],
      subject: WELCOME_SUBJECT,
      html: welcomeEmailHtml(email),
    });
    if (mailError) console.error("[event-signup] welcome email failed:", mailError.message);
  } else if (subError.code !== "23505") {
    console.error("[event-signup] newsletter insert failed:", subError.message);
  }

  return NextResponse.json({ ok: true, alreadySignedUp: !!existing });
}

export async function GET(request: Request) {
  const eventId = new URL(request.url).searchParams.get("eventId") || "";
  const token = request.headers.get("Authorization")?.replace("Bearer ", "");
  if (!token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data: { user } } = await supabase.auth.getUser(token);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!UUID_RE.test(eventId)) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const { data: event } = await supabase
    .from("events").select("id, title, date, location, user_id").eq("id", eventId).single();
  const isAdmin = !!user.email && user.email === process.env.ADMIN_EMAIL;
  if (!event || (event.user_id !== user.id && !isAdmin))
    return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const { data: signups, error } = await fetchAllRows<{ name: string; email: string; phone: string | null; created_at: string; entered_at: string | null; guest_type: string | null; guest_type_other: string | null }>(
    (from, to) => supabase.from("event_signups")
      .select("name, email, phone, created_at, entered_at, guest_type, guest_type_other")
      .eq("event_id", eventId)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to)
  );
  if (error) {
    console.error("[event-signup] list failed:", error.message);
    return NextResponse.json({ error: "Couldn't load sign-ups. Has the event_signups table been created?" }, { status: 500 });
  }

  // Tell the host which sign-ups are new people and which already hold a
  // ticket to this event (matched on cleaned, lower-cased email).
  const { data: tickets } = await fetchAllRows<{ id: string; user_email: string }>(
    (from, to) => supabase.from("tickets")
      .select("id, user_email")
      .eq("event_id", eventId)
      .in("status", ["valid", "scanned"])
      .order("id")
      .range(from, to)
  );
  const ticketEmails = new Set(tickets.map(t => sanitizeEmail(t.user_email || "").toLowerCase()));

  return NextResponse.json({
    event: { title: event.title, date: event.date, location: event.location },
    signups: signups.map(s => ({ ...s, hasTicket: ticketEmails.has(s.email) })),
  });
}
