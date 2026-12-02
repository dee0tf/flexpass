import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { sanitizeEmail, isDeliverableEmail } from "@/lib/sanitizeEmail";
import { logPaymentEvent } from "@/lib/logPaymentEvent";
import { sendEmail, sendEmailBatch } from "@/lib/email";
import { allowRequest } from "@/lib/rateLimit";
import { fetchAllRows } from "@/lib/fetchAllRows";

// Test sends go only to the host, but cap them so the endpoint can't be
// used to fire off unlimited emails.
const TEST_RATE_LIMIT = { limit: 10, windowSeconds: 3600 };

function sanitize(s: string) {
  return String(s).replace(/[<>"']/g, "").slice(0, 2000);
}

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/** Confirms the bearer token belongs to the owner of `eventId`. */
async function authorizeHost(request: Request, eventId: string | null | undefined) {
  const token = request.headers.get("Authorization")?.replace("Bearer ", "");
  if (!token) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const { data: { user } } = await supabase.auth.getUser(token);
  if (!user) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!eventId) return { error: NextResponse.json({ error: "eventId is required" }, { status: 400 }) };

  const { data: event } = await supabase
    .from("events").select("title, user_id, date, location").eq("id", eventId).single();
  if (!event || event.user_id !== user.id)
    return { error: NextResponse.json({ error: "Event not found" }, { status: 404 }) };
  return { user, event };
}

type Audience = { key: string; name: string; emails: string[] };

/**
 * Valid ticket holders grouped by ticket tier. A tier's key is its id; the
 * few legacy tickets without a tier_id are matched to a current tier by
 * name, or grouped under "name:<tier name>" if that tier no longer exists.
 * Emails are cleaned (fancy fonts, invisible characters) and deduped per tier.
 */
async function audienceByTier(eventId: string): Promise<Audience[]> {
  const [{ data: tiers }, { data: tickets, error: ticketsError }] = await Promise.all([
    supabase.from("ticket_tiers").select("id, name, created_at").eq("event_id", eventId).order("created_at"),
    // Paged: a plain select silently stops at 1000 rows, which would drop
    // attendees from a big event's announcement.
    fetchAllRows<{ user_email: string; tier_id: string | null; tier_name: string | null }>((from, to) =>
      supabase.from("tickets").select("user_email, tier_id, tier_name")
        .eq("event_id", eventId).eq("status", "valid").order("id").range(from, to)),
  ]);
  if (ticketsError) throw new Error(ticketsError.message);

  const norm = (s: string | null | undefined) => (s || "").trim().toLowerCase();
  const tierIdByName = new Map((tiers || []).map((t) => [norm(t.name), t.id as string]));
  const groups = new Map<string, Audience>();
  for (const t of tiers || []) groups.set(t.id, { key: t.id, name: String(t.name).trim(), emails: [] });

  for (const ticket of tickets || []) {
    const key = ticket.tier_id && groups.has(ticket.tier_id) ? ticket.tier_id
      : tierIdByName.get(norm(ticket.tier_name)) ?? `name:${norm(ticket.tier_name) || "other"}`;
    if (!groups.has(key)) groups.set(key, { key, name: String(ticket.tier_name || "Other").trim(), emails: [] });
    groups.get(key)!.emails.push(sanitizeEmail(String(ticket.user_email)).toLowerCase());
  }
  for (const g of groups.values()) g.emails = [...new Set(g.emails)];
  return [...groups.values()];
}

/** Ticket tiers with how many attendees each would reach, for the "Send to" picker. */
export async function GET(request: Request) {
  const eventId = new URL(request.url).searchParams.get("eventId");
  const auth = await authorizeHost(request, eventId);
  if ("error" in auth) return auth.error;

  const groups = await audienceByTier(eventId!);
  // Each attendee gets an anonymous number so the page can count exactly how
  // many people a combination of tiers reaches (someone in two tiers counts
  // once) without the browser ever seeing attendee emails.
  const index = new Map<string, number>();
  for (const g of groups) for (const e of g.emails) if (!index.has(e)) index.set(e, index.size);
  return NextResponse.json({
    tiers: groups.map((g) => ({ key: g.key, name: g.name, attendees: g.emails.length, members: g.emails.map((e) => index.get(e)!) })),
    totalAttendees: index.size,
  });
}

export async function POST(request: Request) {
  let body: { eventId?: string; subject?: string; message?: string; test?: boolean; tierKeys?: unknown };
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { eventId, subject, message } = body;
  // Test mode: send the exact same email to the host only, so they can see
  // how it lands before it goes to every attendee.
  const isTest = body.test === true;
  // Optional audience filter: only these tiers (keys from GET). Omitted or
  // empty = every valid ticket holder.
  const tierKeys = Array.isArray(body.tierKeys) ? body.tierKeys.filter((k): k is string => typeof k === "string") : [];
  if (!eventId || !subject?.trim() || !message?.trim()) {
    return NextResponse.json({ error: "eventId, subject and message are required" }, { status: 400 });
  }

  const auth = await authorizeHost(request, eventId);
  if ("error" in auth) return auth.error;
  const { user, event } = auth;

  const safeSubject = sanitize(subject);
  const safeMessage = sanitize(message).replace(/\n/g, "<br>");
  const eventDate = new Date(event.date).toLocaleDateString("en-NG", {
    weekday: "short", month: "short", day: "numeric", year: "numeric",
  });

  const testBanner = isTest
    ? `<div style="background:#FFB700;color:#0E0D0D;padding:10px 16px;font-size:13px;font-weight:600;text-align:center">
    TEST EMAIL — only you received this. Your attendees will get the same email without this banner.
  </div>`
    : "";

  const html = `<!DOCTYPE html><html>
<head><meta charset="utf-8"><style>
  body{font-family:'Helvetica Neue',Arial,sans-serif;background:#f4f4f4;margin:0;padding:0}
  .wrap{max-width:580px;margin:30px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,.08)}
  .header{background:linear-gradient(135deg,#480082,#9F67FE);padding:28px 32px}
  .header h1{color:#fff;margin:0;font-size:22px;font-weight:700}
  .header p{color:rgba(255,255,255,.7);margin:6px 0 0;font-size:14px}
  .body{padding:32px}
  .label{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#9F67FE;font-weight:600;margin-bottom:4px}
  .message{background:#f9f8ff;border-left:3px solid #9F67FE;padding:16px 18px;border-radius:0 8px 8px 0;font-size:15px;line-height:1.65;color:#1a1a2e}
  .meta{margin-top:24px;display:flex;gap:16px;flex-wrap:wrap}
  .meta-item{font-size:13px;color:#666;background:#f4f4f4;padding:8px 14px;border-radius:20px}
  .footer{padding:20px 32px;background:#fafafa;border-top:1px solid #eee;font-size:12px;color:#999;text-align:center}
</style></head>
<body>
<div class="wrap">
  ${testBanner}
  <div class="header">
    <h1>Message from your event organiser</h1>
    <p>${sanitize(event.title)}</p>
  </div>
  <div class="body">
    <div class="label">Message</div>
    <div class="message">${safeMessage}</div>
    <div class="meta">
      <span class="meta-item">📅 ${eventDate}</span>
      <span class="meta-item">📍 ${sanitize(event.location)}</span>
    </div>
  </div>
  <div class="footer">
    You received this because you have a ticket for <strong>${sanitize(event.title)}</strong> on FlexPass.<br>
    <a href="https://www.flexpasshq.com" style="color:#480082">www.flexpasshq.com</a>
  </div>
</div>
</body></html>`;

  const subjectLine = `${sanitize(event.title)}: ${safeSubject}`;

  // --- Test send: host's own inbox only. ---
  if (isTest) {
    const hostEmail = sanitizeEmail(user.email || "");
    if (!isDeliverableEmail(hostEmail))
      return NextResponse.json({ error: "Your account has no email address we can send a test to." }, { status: 400 });
    if (!(await allowRequest(supabase, `event-email-test:${user.id}`, TEST_RATE_LIMIT)))
      return NextResponse.json({ error: "You've sent several tests recently — please wait a bit before sending another." }, { status: 429 });

    const { error } = await sendEmail({
      from: "FlexPass <tickets@flexpasshq.com>",
      to: [hostEmail],
      subject: `[TEST] ${subjectLine}`,
      html,
    });
    await logPaymentEvent({
      source: "send-event-email", eventType: "event_email_test",
      status: error ? "error" : "success",
      eventId, email: hostEmail,
      message: error ? `${error.provider}: ${error.message}` : `Test sent: ${safeSubject.slice(0, 150)}`,
    });
    if (error) return NextResponse.json({ error: "We couldn't send the test email. Please try again." }, { status: 502 });
    return NextResponse.json({ test: true, sentTo: hostEmail });
  }

  // --- Real send: valid ticket holders, optionally only in chosen tiers. ---
  // Recipients are always worked out here on the server from the tier keys,
  // never taken from the client.
  const groups = await audienceByTier(eventId);
  const unknown = tierKeys.filter((k) => !groups.some((g) => g.key === k));
  if (unknown.length)
    return NextResponse.json({ error: "One of the selected ticket types no longer exists. Refresh and try again." }, { status: 400 });
  const chosen = tierKeys.length ? groups.filter((g) => tierKeys.includes(g.key)) : groups;

  // Someone holding tickets in two chosen tiers gets one copy, not two.
  const uniqueEmails = [...new Set(chosen.flatMap((g) => g.emails))];
  if (uniqueEmails.length === 0)
    return NextResponse.json({
      error: tierKeys.length ? "No attendees in the selected ticket types yet" : "No attendees for this event yet",
    }, { status: 400 });
  const undeliverable = uniqueEmails.filter((e) => !isDeliverableEmail(e));
  const recipients = uniqueEmails.filter((e) => isDeliverableEmail(e));

  let sent = 0;
  const failed: { email: string; reason: string }[] = undeliverable.map((email) => ({
    email, reason: "Undeliverable address (non-ASCII or malformed)",
  }));

  // One email per attendee, sent through Resend's batch API (100 per request)
  // with automatic Brevo fallback when Resend is out of quota.
  const results = await sendEmailBatch(recipients.map((email) => ({
    from: "FlexPass <tickets@flexpasshq.com>",
    to: [email],
    subject: subjectLine,
    html,
  })));
  const viaBrevo = results.filter((r) => r.data?.provider === "brevo").length;
  results.forEach((r, i) => {
    if (r.error) failed.push({ email: recipients[i], reason: `${r.error.provider}: ${r.error.message}` });
    else sent++;
  });

  // Record every send so "did the host email attendees?" is answerable later.
  for (const f of failed) {
    await logPaymentEvent({
      source: "send-event-email", eventType: "email_failed", status: "error",
      eventId, email: f.email, message: f.reason,
    });
  }
  await logPaymentEvent({
    source: "send-event-email", eventType: "event_email_sent",
    status: failed.length === 0 ? "success" : "error",
    eventId, message: `Sent ${sent} of ${uniqueEmails.length}: ${safeSubject.slice(0, 150)}`,
    metadata: {
      sent, viaBrevo, failed: failed.length, total: uniqueEmails.length, hostUserId: user.id,
      tiers: tierKeys.length ? chosen.map((g) => g.name) : "all",
    },
  });

  return NextResponse.json({ sent, failed: failed.length, total: uniqueEmails.length });
}
