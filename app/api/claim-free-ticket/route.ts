import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { sendTicketEmail } from '@/lib/sendTicketEmail';
import { logPaymentEvent } from '@/lib/logPaymentEvent';
import { createTicketsAtomic } from '@/lib/createTicketsAtomic';
import { sanitizeEmail, isDeliverableEmail, emailWasConverted, UNDELIVERABLE_EMAIL_MESSAGE } from '@/lib/sanitizeEmail';
import { ticketGender } from '@/lib/gender';
import { allowRequest, clientIp } from '@/lib/rateLimit';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// Must match components/CheckoutModal.tsx / app/api/verify-payment/route.ts.
const MAX_FLEXIBLE_GROUP_QUANTITY = 50;
// Per IP, per event.
const CLAIM_RATE_LIMIT = { limit: 15, windowSeconds: 600 };

export async function POST(request: Request) {
  let eventId: string | undefined;
  let email: string | undefined;

  try {
    const body = await request.json();
    ({ eventId, email } = body);
    const { fullName, gender, genders, quantity, tierId, tierName, referralCode } = body;

    // Converts fancy-font letters to plain ones and strips invisible Unicode
    // (see lib/sanitizeEmail). Client already sanitizes, this is defense-in-depth.
    const rawEmail = email;
    if (typeof email === 'string') email = sanitizeEmail(email);

    // --- 1. Input validation ---
    if (!eventId || !email || !fullName || !quantity) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }
    if (!isDeliverableEmail(email)) {
      await logPaymentEvent({
        source: 'claim-free-ticket', eventType: 'email_rejected', status: 'error',
        eventId, email: String(rawEmail), message: 'Undeliverable email address (non-ASCII or malformed)',
      });
      return NextResponse.json({ error: UNDELIVERABLE_EMAIL_MESSAGE }, { status: 400 });
    }
    if (emailWasConverted(rawEmail, email)) {
      await logPaymentEvent({
        source: 'claim-free-ticket', eventType: 'email_normalized', status: 'success',
        eventId, email, message: `Converted "${rawEmail}" to "${email}"`,
      });
    }
    if (typeof quantity !== 'number' || quantity < 1 || quantity > MAX_FLEXIBLE_GROUP_QUANTITY) {
      return NextResponse.json({ error: 'Invalid quantity' }, { status: 400 });
    }

    // The per-email cap below is dodged with fake emails, so cap claims per
    // IP too — otherwise one script can drain a free event. Generous because
    // a whole hostel on campus Wi-Fi can share one IP.
    if (!(await allowRequest(supabase, `claim-free:${eventId}:${clientIp(request)}`, CLAIM_RATE_LIMIT))) {
      return NextResponse.json(
        { error: 'Too many claims from your network — please wait a few minutes and try again.' },
        { status: 429 }
      );
    }

    // --- 2. Fetch the event once — used for price (legacy events), the
    // sales cutoff check, oversell check, and the confirmation email title. ---
    const { data: eventRow, error: eventErr } = await supabase
      .from('events')
      .select('price, total_tickets, sales_end_date, title')
      .eq('id', eventId)
      .single();

    if (eventErr || !eventRow) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    if (eventRow.sales_end_date && new Date(eventRow.sales_end_date) < new Date()) {
      await logPaymentEvent({
        source: 'claim-free-ticket', eventType: 'sales_closed', status: 'error',
        eventId, email, message: `sales_end_date=${eventRow.sales_end_date}`,
      });
      return NextResponse.json({ error: 'Ticket sales have closed for this event' }, { status: 409 });
    }

    // --- 2a. Server-side price/tier verification — frontend cannot self-certify
    // free, and group_size (individual tickets per unit) must come from the
    // DB too, never the client. ---
    let verifiedPrice: number;
    let groupSize = 1;
    let isFlexibleGroup = false;

    if (tierId) {
      const { data: tier, error: tierErr } = await supabase
        .from('ticket_tiers')
        .select('price, event_id, group_size, min_quantity, is_hidden, ends_at')
        .eq('id', tierId)
        .single();

      // Hidden tiers are host-issued giveaways (/api/issue-ticket only) —
      // they're usually ₦0, so without this anyone who reads a tier ID off
      // the public API could claim the host's comps for themselves.
      if (tierErr || !tier || tier.is_hidden) {
        return NextResponse.json({ error: 'Ticket tier not found' }, { status: 404 });
      }

      if (tier.ends_at && new Date(tier.ends_at) < new Date()) {
        return NextResponse.json({ error: 'Sales for this ticket type have ended' }, { status: 409 });
      }

      // Confirm tier actually belongs to the requested event
      if (tier.event_id !== eventId) {
        console.error(`[claim-free-ticket] Tier mismatch: tierId=${tierId} belongs to event=${tier.event_id}, not ${eventId}`);
        await logPaymentEvent({
          source: 'claim-free-ticket', eventType: 'tier_mismatch', status: 'error',
          eventId, email, message: `tierId=${tierId} belongs to event=${tier.event_id}, not ${eventId}`,
        });
        return NextResponse.json({ error: 'Invalid ticket tier for this event' }, { status: 400 });
      }

      verifiedPrice = tier.price;
      groupSize = tier.group_size || 1;
      isFlexibleGroup = !!tier.min_quantity;

      if (tier.min_quantity && quantity < tier.min_quantity) {
        return NextResponse.json(
          { error: `This ticket type requires a minimum of ${tier.min_quantity} tickets.` },
          { status: 400 }
        );
      }
    } else {
      verifiedPrice = eventRow.price;
    }

    // --- 3. Reject if this is not actually a free ticket ---
    if (verifiedPrice > 0) {
      console.error(`[claim-free-ticket] Attempt to claim paid ticket for free: eventId=${eventId}, tierId=${tierId}, price=${verifiedPrice}`);
      await logPaymentEvent({
        source: 'claim-free-ticket', eventType: 'not_actually_free', status: 'error',
        eventId, email, message: `tierId=${tierId} price=${verifiedPrice}`,
      });
      return NextResponse.json(
        { error: 'This ticket requires payment. Use the standard checkout.' },
        { status: 403 }
      );
    }

    // Total individual attendee tickets this claim will issue.
    const attendeeCount = quantity * groupSize;

    // --- 3b. Anti-bulk-buying: max 6 individual tickets per email per event —
    // raised for flexible group/family tiers, since one person claiming 10+
    // tickets there is the expected use case, not abuse.
    const bulkCap = isFlexibleGroup ? MAX_FLEXIBLE_GROUP_QUANTITY : 6;
    const { count: alreadyOwned } = await supabase
      .from('tickets')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .eq('user_email', email.toLowerCase())
      .in('status', ['valid', 'scanned']);

    if ((alreadyOwned || 0) + attendeeCount > bulkCap) {
      const remaining = Math.max(0, bulkCap - (alreadyOwned || 0));
      await logPaymentEvent({
        source: 'claim-free-ticket', eventType: 'anti_bulk_rejected', status: 'error',
        eventId, email, message: `alreadyOwned=${alreadyOwned} attendeeCount=${attendeeCount}`,
      });
      return NextResponse.json(
        { error: remaining <= 0
            ? 'You have already reached the maximum tickets allowed for this event.'
            : `You can only claim ${remaining} more ticket${remaining === 1 ? '' : 's'} for this event.` },
        { status: 409 }
      );
    }

    // --- 4. Create unique base reference for this free claim ---
    const baseRef = `FREE-${crypto.randomUUID()}`;

    // --- 5. Insert verified free tickets atomically — one row per
    // individual attendee. Capacity is checked and enforced inside
    // create_tickets_atomic under a row lock on the tier (or event, for
    // legacy events), so two simultaneous claims for the last slot can't
    // both succeed.
    const ticketsToCreate = Array.from({ length: attendeeCount }, (_, i) => ({
      event_id: eventId!,
      user_email: email!,
      user_name: fullName,
      user_gender: ticketGender(genders, gender, i),
      status: 'valid',
      purchase_reference: attendeeCount > 1 ? `${baseRef}-${i + 1}` : baseRef,
      fee_amount: 0,
      total_amount_paid: 0,
      tier_id: tierId || null,
      tier_name: tierName || 'Free',
      referral_code: referralCode || null,
    }));

    const result = await createTicketsAtomic(supabase, {
      tierId: tierId || null,
      eventId,
      quantity,
      tickets: ticketsToCreate,
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let data: any[];

    if (result.outcome === 'duplicate_reference') {
      await logPaymentEvent({
        source: 'claim-free-ticket', eventType: 'ticket_insert_failed', status: 'error',
        eventId, email, message: 'Duplicate purchase reference generated for free claim',
        metadata: { attendeeCount, tierId: tierId || null },
      });
      return NextResponse.json({ error: 'Something went wrong, please try again' }, { status: 409 });
    } else if (result.outcome === 'sold_out' || result.outcome === 'tier_not_found') {
      const remaining = result.outcome === 'sold_out' ? result.remaining : 0;
      await logPaymentEvent({
        source: 'claim-free-ticket', eventType: 'oversold', status: 'error',
        eventId, email,
        message: result.outcome === 'sold_out'
          ? `tierId=${tierId || 'legacy'} remaining=${remaining} requested=${quantity}`
          : `tierId=${tierId} not found`,
      });
      return NextResponse.json(
        { error: remaining <= 0 ? 'This ticket tier is sold out' : `Only ${remaining} left` },
        { status: 409 }
      );
    } else if (result.outcome === 'error') {
      console.error('[claim-free-ticket] Insert error:', result.message);
      await logPaymentEvent({
        source: 'claim-free-ticket', eventType: 'ticket_insert_failed', status: 'error',
        eventId, email, message: result.message,
        metadata: { attendeeCount, tierId: tierId || null },
      });
      throw new Error(result.message);
    } else {
      data = result.tickets;
    }

    await logPaymentEvent({
      source: 'claim-free-ticket', eventType: 'ticket_created', status: 'success',
      eventId, email, message: `Created ${data.length} ticket(s)`,
      metadata: { ticketIds: data.map(t => t.id) },
    });

    // Send confirmation email server-side (must await — see verify-payment for why).
    try {
      const { error: emailError } = await sendTicketEmail({
        email,
        eventTitle: eventRow?.title || 'your event',
        ticketIds: data.map(t => t.id),
        amount: 0,
      });
      if (emailError) {
        console.error('[claim-free-ticket] Ticket email failed:', emailError);
        await logPaymentEvent({
          source: 'claim-free-ticket', eventType: 'email_failed', status: 'error',
          eventId, email, message: JSON.stringify(emailError),
        });
      }
    } catch (emailErr) {
      console.error('[claim-free-ticket] Ticket email threw:', emailErr);
      await logPaymentEvent({
        source: 'claim-free-ticket', eventType: 'email_failed', status: 'error',
        eventId, email, message: emailErr instanceof Error ? emailErr.message : String(emailErr),
      });
    }

    return NextResponse.json({ ticketIds: data.map(t => t.id) });
  } catch (err: any) {
    console.error('[claim-free-ticket] Unhandled error:', err);
    await logPaymentEvent({
      source: 'claim-free-ticket', eventType: 'unhandled_exception', status: 'error',
      eventId, email, message: err?.message || String(err),
    });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
