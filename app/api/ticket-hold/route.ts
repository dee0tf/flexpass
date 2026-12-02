import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import { logPaymentEvent } from '@/lib/logPaymentEvent';
import { sanitizeEmail, isDeliverableEmail, UNDELIVERABLE_EMAIL_MESSAGE } from '@/lib/sanitizeEmail';
import { allowRequest, clientIp } from '@/lib/rateLimit';
import { resolveDiscount, reserveDiscountError } from '@/lib/discountCodes';

// Service role — reserve_tickets / release_ticket_hold are service_role-only
// (see supabase/migrations/20261001_ticket_holds.sql).
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// How long a buyer has to finish paying before their slot goes back on sale.
const HOLD_TTL_SECONDS = 600;
// Must match verify-payment / CheckoutModal.
const MAX_FLEXIBLE_GROUP_QUANTITY = 50;
const MAX_STANDARD_QUANTITY = 10;
// Per IP, per event. A real buyer reopens checkout a handful of times at most.
const HOLD_RATE_LIMIT = { limit: 20, windowSeconds: 600 };

/**
 * Reserves tickets for a paid checkout BEFORE Paystack opens, so the first
 * buyer to click Pay on the last slot(s) gets them and nobody else can pay
 * for the same slot in the meantime. Returns the reference the Paystack
 * charge must use — verify-payment/webhook match the hold by it.
 */
export async function POST(request: Request) {
  let eventId: string | undefined;
  let email: string | undefined;
  try {
    const body = await request.json();
    ({ eventId, email } = body);
    const { tierId, quantity, discountCode } = body;
    if (typeof email === 'string') email = sanitizeEmail(email);

    if (!eventId || !email || typeof quantity !== 'number' || quantity < 1 || quantity > MAX_FLEXIBLE_GROUP_QUANTITY) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }
    // Reject before Paystack opens — once they've paid we can't turn them away.
    if (!isDeliverableEmail(email)) {
      return NextResponse.json({ error: UNDELIVERABLE_EMAIL_MESSAGE }, { status: 400 });
    }

    // One-hold-per-email is trivially dodged with fake emails, so cap holds
    // per IP too — otherwise a script could keep every remaining ticket
    // permanently "being paid for". Generous because campus Wi-Fi shares IPs.
    if (!(await allowRequest(supabase, `ticket-hold:${eventId}:${clientIp(request)}`, HOLD_RATE_LIMIT))) {
      return NextResponse.json(
        { error: 'Too many checkout attempts from your network — please wait a few minutes and try again.' },
        { status: 429 }
      );
    }

    const { data: eventRow } = await supabase
      .from('events')
      .select('sales_end_date')
      .eq('id', eventId)
      .single();
    if (!eventRow) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }
    if (eventRow.sales_end_date && new Date(eventRow.sales_end_date) < new Date()) {
      return NextResponse.json({ error: 'Ticket sales have closed for this event' }, { status: 409 });
    }

    let groupSize = 1;
    let isFlexibleGroup = false;
    if (tierId) {
      const { data: tier } = await supabase
        .from('ticket_tiers')
        .select('event_id, group_size, min_quantity, ends_at, is_hidden')
        .eq('id', tierId)
        .single();
      // Hidden tiers are host-issued giveaways (/api/issue-ticket) — never
      // shown publicly, so never sellable through checkout either.
      if (!tier || tier.event_id !== eventId || tier.is_hidden) {
        return NextResponse.json({ error: 'Invalid ticket tier for this event' }, { status: 400 });
      }
      if (tier.ends_at && new Date(tier.ends_at) < new Date()) {
        return NextResponse.json({ error: 'Sales for this ticket type have ended' }, { status: 409 });
      }
      groupSize = tier.group_size || 1;
      isFlexibleGroup = !!tier.min_quantity;
      if (tier.min_quantity ? quantity < tier.min_quantity : quantity > MAX_STANDARD_QUANTITY) {
        return NextResponse.json({ error: 'Invalid quantity' }, { status: 400 });
      }
    }

    // Same per-buyer cap verify-payment enforces — checked up front too, so
    // a buyer over the limit is stopped before paying rather than after.
    const bulkCap = isFlexibleGroup ? MAX_FLEXIBLE_GROUP_QUANTITY : 6;
    const { count: alreadyOwned } = await supabase
      .from('tickets')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .eq('user_email', email.toLowerCase())
      .in('status', ['valid', 'scanned']);
    if ((alreadyOwned || 0) + quantity * groupSize > bulkCap) {
      const remaining = Math.max(0, bulkCap - (alreadyOwned || 0));
      return NextResponse.json(
        { error: remaining <= 0
            ? `You have already reached the maximum tickets allowed for this event (${bulkCap} per person).`
            : `You can only buy ${remaining} more ticket${remaining === 1 ? '' : 's'} for this event.` },
        { status: 409 }
      );
    }

    // One live hold per buyer per event — reopening checkout replaces the
    // previous hold instead of stacking up slots nobody is paying for.
    await supabase
      .from('ticket_holds')
      .update({ status: 'released' })
      .eq('event_id', eventId)
      .eq('email', email.toLowerCase())
      .eq('status', 'active');

    const reference = `FP-${crypto.randomUUID()}`;

    // Discount code: re-checked and re-priced here from the DB. This price is
    // stamped on the hold and is what verify-payment / the webhook charge
    // against — whatever the browser previewed is never trusted.
    let discount: Awaited<ReturnType<typeof resolveDiscount>> | null = null;
    if (discountCode) {
      discount = await resolveDiscount(supabase, {
        eventId, tierId: tierId || null, rawCode: discountCode, quantity, email: email.toLowerCase(),
      });
      if (!discount.ok) {
        return NextResponse.json({ error: discount.error, reason: 'DISCOUNT' }, { status: 409 });
      }
    }

    const { data, error } = discount?.ok
      ? await supabase.rpc('reserve_discounted_tickets', {
          p_code_id: discount.code.id,
          p_tier_id: tierId || null,
          p_event_id: eventId,
          p_quantity: quantity,
          p_email: email.toLowerCase(),
          p_reference: reference,
          p_unit_price: discount.unitPrice,
          p_ttl_seconds: HOLD_TTL_SECONDS,
        })
      : await supabase.rpc('reserve_tickets', {
          p_tier_id: tierId || null,
          p_event_id: eventId,
          p_quantity: quantity,
          p_email: email.toLowerCase(),
          p_reference: reference,
          p_ttl_seconds: HOLD_TTL_SECONDS,
        });

    if (error) throw new Error(error.message);

    if (!data?.ok && discount?.ok) {
      const msg = reserveDiscountError(data?.reason, discount.code.code, data?.remaining);
      if (msg) return NextResponse.json({ error: msg, reason: 'DISCOUNT' }, { status: 409 });
    }

    if (!data?.ok) {
      if (data?.reason === 'HELD') {
        const mins = data.next_release_at
          ? Math.max(1, Math.ceil((new Date(data.next_release_at).getTime() - Date.now()) / 60000))
          : Math.ceil(HOLD_TTL_SECONDS / 60);
        return NextResponse.json(
          {
            error: data.remaining > 0
              ? `Only ${data.remaining} left right now — someone else is paying for the rest. Try a smaller quantity, or try again in about ${mins} minute${mins === 1 ? '' : 's'}.`
              : `Someone else is currently paying for the last ticket(s). If they don't complete payment it'll be released — try again in about ${mins} minute${mins === 1 ? '' : 's'}.`,
            reason: 'HELD',
          },
          { status: 409 }
        );
      }
      if (data?.reason === 'TIER_NOT_FOUND') {
        return NextResponse.json({ error: 'Invalid ticket tier for this event' }, { status: 400 });
      }
      return NextResponse.json(
        { error: data?.remaining > 0 ? `Only ${data.remaining} left` : 'This ticket type is sold out', reason: 'SOLD_OUT' },
        { status: 409 }
      );
    }

    return NextResponse.json({
      reference,
      expiresAt: data.expires_at,
      // Checkout charges exactly this unit price (null = normal price).
      unitPrice: discount?.ok ? discount.unitPrice : null,
    });
  } catch (err: unknown) {
    console.error('[ticket-hold] Unhandled error:', err);
    await logPaymentEvent({
      source: 'checkout-funnel', eventType: 'hold_failed', status: 'error',
      eventId, email, message: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ error: 'Could not reserve tickets, please try again' }, { status: 500 });
  }
}

/**
 * Buyer closed Paystack without paying — release the hold so the slot goes
 * straight back on sale instead of waiting for it to expire. Only ever
 * releases an active hold; a paid (consumed) one is untouched.
 */
export async function DELETE(request: Request) {
  try {
    const { reference } = await request.json();
    if (typeof reference !== 'string' || !reference.startsWith('FP-') || reference.length > 100) {
      return NextResponse.json({ error: 'Invalid reference' }, { status: 400 });
    }
    const { error } = await supabase.rpc('release_ticket_hold', { p_reference: reference });
    if (error) throw new Error(error.message);
    return NextResponse.json({ released: true });
  } catch (err: unknown) {
    console.error('[ticket-hold] Release failed:', err);
    return NextResponse.json({ error: 'Could not release hold' }, { status: 500 });
  }
}
