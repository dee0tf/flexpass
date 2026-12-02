"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { Plus, Minus, Loader2, Check, X } from "lucide-react";
import { Toast, ToastState, ToastType } from "@/components/Toast";
import { usePaystackPayment } from "react-paystack";
import { useRouter } from "next/navigation";
import { trackCheckoutEvent } from "@/lib/trackCheckoutEvent";
import { sanitizeEmail, isDeliverableEmail, UNDELIVERABLE_EMAIL_MESSAGE } from "@/lib/sanitizeEmail";
import { genderMark, GENDERS } from "@/lib/gender";
import { checkoutTotals } from "@/lib/platformFee";
import { friendlyError } from "@/lib/friendlyError";
import { discountedUnitPrice, type DiscountTerms } from "@/lib/discountMath";

const PAYSTACK_KEY = process.env.NEXT_PUBLIC_PAYSTACK_KEY;

export interface TicketTier {
  id: string;
  name: string;
  price: number;
  remaining?: number;
  ends_at?: string | null;
  group_size?: number;
  description?: string | null;
  min_quantity?: number | null;
  bulk_discount_qty?: number | null;
  bulk_discount_percent?: number | null;
}

// Flexible group tickets (min_quantity set) can never exceed this per
// checkout, regardless of remaining stock or the tier's own min_quantity —
// keeps a single family/table purchase from becoming an unbounded bulk buy.
const MAX_FLEXIBLE_GROUP_QUANTITY = 50;

interface CheckoutModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eventTitle: string;
  eventId: string;
  price: number;
  tiers?: TicketTier[];
  legacyRemaining?: number;
}

interface PaystackSuccessResponse {
  reference: string;
  message: string;
  status: string;
  trans: string;
  transaction: string;
  trxref: string;
}

// Shared input style — always adapts to dark/light via CSS vars
const inputStyle: React.CSSProperties = {
  backgroundColor: "var(--input-bg)",
  border: "1px solid var(--input-border)",
  color: "var(--text-primary)",
};
const labelStyle: React.CSSProperties = { color: "var(--text-secondary)" };

export default function CheckoutModal({
  open,
  onOpenChange,
  eventTitle,
  eventId,
  price: basePrice,
  tiers = [],
  legacyRemaining,
}: CheckoutModalProps) {
  const [quantity, setQuantity] = useState(1);
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [nameError, setNameError] = useState("");
  const fullName = `${firstName.trim()} ${lastName.trim()}`.trim();
  // One pick per ticket (index 0 is the buyer) - see orderGenders below.
  const [genders, setGenders] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [paystackActive, setPaystackActive] = useState(false);
  const [selectedTier, setSelectedTier] = useState<TicketTier | null>(null);
  const [subaccountCode, setSubaccountCode] = useState<string | null>(null);
  const [referralCode, setReferralCode] = useState<string | null>(null);
  // Discount code. `applied` is only a preview; /api/ticket-hold re-checks it
  // and fixes the real price when the buyer taps Pay.
  const [codeInput, setCodeInput] = useState("");
  const [codeOpen, setCodeOpen] = useState(false);
  const [codeError, setCodeError] = useState("");
  const [applyingCode, setApplyingCode] = useState(false);
  const [applied, setApplied] = useState<{ code: string; label: string; terms: DiscountTerms } | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const showToast = useCallback((message: string, type: ToastType = "error") => {
    setToast({ message, type });
  }, []);
  const router = useRouter();
  // Tracks whether the current Paystack popup ended in onSuccess, so onClose
  // (which also fires after a successful payment) doesn't double-log it as
  // an abandoned checkout.
  const paidRef = useRef(false);
  // Reference of the ticket hold placed for the current Paystack attempt —
  // the charge is made under this reference so verify-payment/webhook can
  // match it to the hold. Released if the buyer closes Paystack unpaid.
  const holdRefRef = useRef<string | null>(null);
  // Bank transfers can still land after the popup closes — don't release the
  // hold in that case, just let it expire naturally.
  const transferPendingRef = useRef(false);
  const [isReserving, setIsReserving] = useState(false);
  // Plays the exit animation before the parent unmounts us. Exit (220ms) is
  // shorter than entry — see .fp-sheet in globals.css.
  const [closing, setClosing] = useState(false);
  useEffect(() => { if (open) setClosing(false); }, [open]);
  const requestClose = useCallback(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { onOpenChange(false); return; }
    setClosing(true);
    setTimeout(() => onOpenChange(false), 220);
  }, [onOpenChange]);
  // Which way the quantity number rolls: +1 up, -1 down, 0 no animation.
  const qtyDirRef = useRef(0);

  useEffect(() => {
    const code = sessionStorage.getItem(`ref_${eventId}`);
    if (code) setReferralCode(code);
  }, [eventId]);

  // Funnel: fires once per modal open — the closest thing to "started checkout".
  useEffect(() => {
    if (open) {
      paidRef.current = false;
      trackCheckoutEvent("checkout_opened", { eventId });
    }
  }, [open, eventId]);

  useEffect(() => {
    fetch(`/api/event-subaccount?eventId=${eventId}`)
      .then(r => r.json())
      .then(d => setSubaccountCode(d.subaccount_code || null))
      .catch(() => {});
  }, [eventId]);

  useEffect(() => {
    if (tiers.length === 1) setSelectedTier(tiers[0]);
  }, [tiers]);

  // Flexible group tiers have a minimum headcount — default the stepper to
  // it (instead of 1) whenever the buyer (re)selects such a tier.
  useEffect(() => {
    setQuantity(selectedTier?.min_quantity ? selectedTier.min_quantity : 1);
  }, [selectedTier]);

  // Codes can be limited to certain tiers, so re-check when the tier changes.
  const appliedCodeRef = useRef<string | null>(null);
  useEffect(() => { appliedCodeRef.current = applied?.code ?? null; }, [applied]);
  useEffect(() => {
    if (appliedCodeRef.current) applyCode(appliedCodeRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTier?.id]);

  // Lock/unlock body scroll with modal open state
  useEffect(() => {
    if (open && !paystackActive) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => { document.body.style.overflow = ""; };
  }, [open, paystackActive]);

  // sanitizeEmail already converted fancy-font letters as they typed; anything
  // still non-ASCII can't receive the ticket email, so block it before payment.
  const validateEmail = (v: string) => isDeliverableEmail(v);
  // Emoji in the name broke ticket delivery for at least one buyer — it can
  // blow past a byte-length limit somewhere downstream (Paystack metadata)
  // and truncate the JSON payload mid-string, silently losing event_id along
  // with it. Reject it here, with a clear reason, before it ever gets that far.
  const EMOJI_REGEX = /\p{Extended_Pictographic}/u;
  const hasEmoji = (v: string) => EMOJI_REGEX.test(v);

  const isLegacyEvent = tiers.length === 0;
  const finalPrice = isLegacyEvent ? basePrice : (selectedTier ? selectedTier.price : 0);
  const groupSize = !isLegacyEvent && selectedTier?.group_size ? selectedTier.group_size : 1;
  // Every individual ticket carries its own gender (some events price by
  // gender and it's checked at the door), so collect one per attendee.
  const attendeeCount = quantity * groupSize;
  const orderGenders = Array.from({ length: attendeeCount }, (_, i) => genders[i] || "");
  const gender = orderGenders[0];
  const setTicketGender = (i: number, g: string) =>
    setGenders(prev => { const next = [...prev]; next[i] = g; return next; });
  const setAllGenders = (g: string) => setGenders(Array.from({ length: attendeeCount }, () => g));
  // Running 1-for-1 tally: every ticket needs exactly one pick.
  const pickedCount = orderGenders.filter(Boolean).length;
  const maleCount = orderGenders.filter(g => g === "Male").length;
  const femaleCount = orderGenders.filter(g => g === "Female").length;
  const allPicked = pickedCount === attendeeCount;
  const isFlexibleGroup = !isLegacyEvent && !!selectedTier?.min_quantity;
  const minQuantity = isFlexibleGroup ? (selectedTier!.min_quantity as number) : 1;
  // A flexible-group order is still one person's own checkout — cap it well
  // below "unbounded" regardless of remaining stock or the tier's own
  // min_quantity, so it can't be used to sidestep the per-buyer ticket limit.
  const perOrderCap = isFlexibleGroup ? MAX_FLEXIBLE_GROUP_QUANTITY : 10;
  const bulkDiscountActive = isFlexibleGroup
    && !!selectedTier?.bulk_discount_qty
    && !!selectedTier?.bulk_discount_percent
    && quantity >= (selectedTier!.bulk_discount_qty as number);
  const bulkPrice = bulkDiscountActive
    ? Math.round(finalPrice * (1 - (selectedTier!.bulk_discount_percent as number) / 100) * 100) / 100
    : finalPrice;
  // Same math the server uses to fix the price at Pay time (lib/discountMath).
  const effectiveUnitPrice = applied && finalPrice > 0
    ? discountedUnitPrice(finalPrice, bulkPrice, applied.terms)
    : bulkPrice;
  const { subtotal, fee, total: totalAmount } = checkoutTotals(effectiveUnitPrice, quantity);
  const preCodeSubtotal = Math.round(bulkPrice * quantity * 100) / 100;
  const codeSavings = applied ? Math.max(0, Math.round((preCodeSubtotal - subtotal) * 100) / 100) : 0;
  const isFree = totalAmount === 0 && (isLegacyEvent || !!selectedTier);

  const resetForm = () => {
    setQuantity(1); setEmail(""); setFirstName(""); setLastName(""); setGenders([]); setSelectedTier(null);
    setNameError("");
    setApplied(null); setCodeInput(""); setCodeError(""); setCodeOpen(false);
  };

  async function applyCode(raw: string = codeInput) {
    const code = raw.trim();
    if (!code) { setCodeError("Type your discount code first."); return; }
    setApplyingCode(true);
    setCodeError("");
    try {
      const res = await fetch("/api/discount/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId, tierId: selectedTier?.id || null, code, quantity, email: email || null }),
      });
      const data = await res.json();
      if (!res.ok) { setApplied(null); setCodeError(data.error || "That code didn't work."); return; }
      setApplied({ code: data.code, label: data.label, terms: data.terms });
      setCodeInput(data.code);
    } catch (err) {
      setApplied(null);
      setCodeError(friendlyError(err));
    } finally {
      setApplyingCode(false);
    }
  }
  const removeCode = () => { setApplied(null); setCodeError(""); };

  const handleClaimFree = async () => {
    // Synchronous re-check — don't rely solely on onBlur/canProceed timing,
    // since a paste-then-click can reach here before a blur event fires.
    if (hasEmoji(firstName) || hasEmoji(lastName)) {
      setNameError('Emoji aren\'t supported in your name — please remove it and use letters only.');
      return;
    }
    trackCheckoutEvent("checkout_initiated", {
      eventId, email, tierId: selectedTier?.id || null, tierName: selectedTier?.name || null,
      quantity, isFree: true,
    });
    setIsSaving(true);
    try {
      const res = await fetch("/api/claim-free-ticket", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId, email, fullName, gender, genders: orderGenders, quantity,
          tierId: selectedTier?.id || null,
          tierName: selectedTier?.name || (isLegacyEvent ? "Standard" : null),
          referralCode: referralCode || null,
        }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "Failed to claim ticket");

      onOpenChange(false);
      resetForm();
      const ids: string[] = result.ticketIds;
      router.push(ids.length > 1 ? `/tickets/order?ids=${ids.join(",")}` : `/tickets/${ids[0]}`);
    } catch (err: any) {
      showToast("We couldn't get your ticket. " + friendlyError(err), "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleSuccess = async (reference: PaystackSuccessResponse) => {
    paidRef.current = true;
    setPaystackActive(false);
    document.body.style.overflow = "";
    setIsSaving(true);
    try {
      const res = await fetch("/api/verify-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reference: reference.reference,
          eventId, email, fullName, gender, genders: orderGenders, quantity,
          tierId: selectedTier?.id || null,
          tierName: selectedTier?.name || (isLegacyEvent ? "Standard" : null),
          price: finalPrice, fee,
          referralCode: referralCode || null,
        }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "Payment verification failed");

      onOpenChange(false);
      resetForm();
      const ids: string[] = result.ticketIds;
      router.push(ids.length > 1 ? `/tickets/order?ids=${ids.join(",")}` : `/tickets/${ids[0]}`);
    } catch (error: any) {
      showToast("We couldn't confirm your ticket. " + friendlyError(error), "error");
    } finally {
      setIsSaving(false);
    }
  };

  const releaseHold = (reference: string) => {
    // keepalive so the release still goes out if the tab is closing.
    fetch("/api/ticket-hold", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference }),
      keepalive: true,
    }).catch(() => {});
  };

  const handlePaystackClose = () => {
    // react-paystack calls onClose after a successful payment too, once
    // the popup itself closes — only log abandonment if onSuccess never fired.
    if (!paidRef.current) {
      trackCheckoutEvent("checkout_abandoned", {
        eventId, email, tierId: selectedTier?.id || null, tierName: selectedTier?.name || null,
        quantity, isFree: false,
      });
      // Unpaid — hand the reserved slot(s) straight back to other buyers.
      if (holdRefRef.current && !transferPendingRef.current) releaseHold(holdRefRef.current);
    }
    holdRefRef.current = null;
    setPaystackActive(false);
    document.body.style.overflow = "";
  };

  const paystackConfig: any = {
    email,
    amount: Math.round(totalAmount * 100),
    publicKey: PAYSTACK_KEY || "",
    onBankTransferConfirmationPending: () => { transferPendingRef.current = true; },
    // Carried through to the Paystack webhook as event.data.metadata — the
    // webhook's fallback ticket creation needs these to recover a purchase
    // if the client never reaches /api/verify-payment (closed tab, dropped
    // connection, etc. right after payment succeeds).
    metadata: {
      event_id: eventId,
      full_name: fullName,
      gender: gender || null,
      // Compact "MFF" form — metadata size is limited (see createFallbackTicket)
      genders: orderGenders.map(g => g.charAt(0)).join(""),
      quantity,
      tier_id: selectedTier?.id || null,
      tier_name: selectedTier?.name || (isLegacyEvent ? "Standard" : null),
      referral_code: referralCode || null,
      // Informational only. The price comes from the server-side hold.
      discount_code: applied?.code || null,
    },
    ...(subaccountCode ? { subaccount: subaccountCode, bearer: "subaccount" } : {}),
  };
  const initializePayment = usePaystackPayment(paystackConfig);

  // Reserve the ticket(s) first, then open Paystack — whoever clicks Pay
  // first on the last slot holds it while they pay, so nobody else can be
  // charged for a ticket that's no longer there.
  const handlePay = async () => {
    if (!canProceed || isReserving) return;
    // Same synchronous re-check as handleClaimFree — a
    // paste-then-click can beat the onBlur handler here too.
    if (hasEmoji(firstName) || hasEmoji(lastName)) {
      setNameError('Emoji aren\'t supported in your name — please remove it and use letters only.');
      return;
    }
    trackCheckoutEvent("checkout_initiated", {
      eventId, email, tierId: selectedTier?.id || null,
      tierName: selectedTier?.name || null, quantity, isFree: false,
    });
    setIsReserving(true);
    try {
      const res = await fetch("/api/ticket-hold", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId, email, tierId: selectedTier?.id || null, quantity, discountCode: applied?.code || null }),
      });
      const result = await res.json();
      if (!res.ok) {
        if (result.reason === "DISCOUNT") {
          // The code stopped working (used up, expired, already used). Drop
          // it so the buyer sees the normal price before trying again.
          setApplied(null);
          setCodeOpen(true);
          setCodeError(result.error);
        }
        showToast(result.error || "Could not reserve your ticket, please try again.", "error");
        return;
      }
      // Charge exactly what the server priced the hold at.
      const chargeTotal = typeof result.unitPrice === "number"
        ? checkoutTotals(result.unitPrice, quantity).total
        : totalAmount;
      holdRefRef.current = result.reference;
      transferPendingRef.current = false;
      paidRef.current = false;
      // Hide our modal + backdrop before Paystack opens
      // so Paystack has a clean, unobstructed viewport
      setPaystackActive(true);
      document.body.style.overflow = "";
      initializePayment({
        config: { ...paystackConfig, reference: result.reference, amount: Math.round(chargeTotal * 100) },
        onSuccess: handleSuccess,
        onClose: handlePaystackClose,
      });
    } catch {
      showToast("Could not reserve your ticket, please check your connection and try again.", "error");
    } finally {
      setIsReserving(false);
    }
  };

  const canProceed = !!email && validateEmail(email) && !!firstName.trim() && !!lastName.trim() && orderGenders.every(Boolean) && !emailError && !nameError && quantity >= minQuantity;

  if (!open) return null;

  return (
    <>
      <Toast toast={toast} onClose={() => setToast(null)} />
      {/* Backdrop — hidden when Paystack is active so its own UI shows cleanly */}
      {!paystackActive && (
        <div
          className={`${closing ? "closing " : ""}fp-scrim fixed inset-0 z-40 bg-black/60`}
          onClick={requestClose}
        />
      )}

      {/* Modal — hidden when Paystack is active to avoid visual interference */}
      {!paystackActive && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 pointer-events-none">
          <div
            className={`${closing ? "closing " : ""}fp-sheet relative w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden pointer-events-auto`}
            style={{ backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)", maxHeight: "92vh" }}
            onClick={e => e.stopPropagation()}
          >
            {/* Brand top bar */}
            <div className="h-1 w-full grad-brand" />

            {/* Header */}
            <div className="flex items-center justify-between px-6 pt-5 pb-4"
              style={{ borderBottom: "1px solid var(--card-border)" }}>
              <h2 className="font-display font-bold text-lg pr-4 truncate" style={{ color: "var(--text-primary)" }}>
                {eventTitle}
              </h2>
              <button onClick={requestClose} aria-label="Close checkout"
                className="fp-press p-2 rounded-xl hover:opacity-70 flex-shrink-0"
                style={{ color: "var(--text-muted)" }}>
                <X size={20} />
              </button>
            </div>

            {/* Scrollable body */}
            <div className="overflow-y-auto px-6 pb-6" style={{ maxHeight: "calc(92vh - 80px)" }}>
              <div className="space-y-5 pt-4">

                {/* Tier selection */}
                {tiers.length > 1 && (
                  <div className="space-y-3">
                    <label className="text-sm font-medium" style={labelStyle}>Select Ticket Type</label>
                    <div className="grid gap-2">
                      {tiers.map(tier => {
                        const soldOut = tier.remaining !== undefined && tier.remaining <= 0;
                        const expired = tier.ends_at ? new Date(tier.ends_at) < new Date() : false;
                        const unavailable = soldOut || expired;
                        const isSelected = selectedTier?.id === tier.id;
                        return (
                          <div key={tier.id}
                            onClick={() => !unavailable && setSelectedTier(tier)}
                            className="fp-press p-3 rounded-xl flex items-center justify-between"
                            style={{
                              border: isSelected && !unavailable
                                ? `2px solid var(--brand-indigo)`
                                : `1px solid var(--card-border)`,
                              backgroundColor: isSelected && !unavailable
                                ? "rgba(72,0,130,0.07)"
                                : unavailable ? "rgba(0,0,0,0.03)" : "var(--surface-raised)",
                              cursor: unavailable ? "not-allowed" : "pointer",
                              opacity: unavailable ? 0.5 : 1,
                            }}>
                            <div>
                              <p className="font-bold flex items-center gap-1.5" style={{ color: "var(--text-primary)" }}>
                                {tier.name}
                                {tier.group_size !== undefined && tier.group_size > 1 && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full"
                                    style={{ backgroundColor: "rgba(72,0,130,0.1)", color: "var(--brand-indigo)" }}>
                                    Group of {tier.group_size}
                                  </span>
                                )}
                                {!!tier.min_quantity && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full"
                                    style={{ backgroundColor: "rgba(72,0,130,0.1)", color: "var(--brand-indigo)" }}>
                                    Family/Group · min {tier.min_quantity}
                                  </span>
                                )}
                              </p>
                              <p className="text-sm" style={{ color: "var(--text-muted)" }}>
                                {tier.price === 0 ? "Free" : `₦${tier.price.toLocaleString()}`}
                                {tier.group_size !== undefined && tier.group_size > 1 && " total"}
                              </p>
                              {tier.description && (
                                <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>{tier.description}</p>
                              )}
                              {soldOut
                                ? <p className="text-xs font-semibold text-red-500 mt-0.5">Sold out</p>
                                : expired
                                ? <p className="text-xs font-semibold mt-0.5" style={{ color: "var(--text-muted)" }}>Sale ended</p>
                                : tier.remaining !== undefined && tier.remaining <= 10
                                ? (() => {
                                    const isGroup = !!tier.group_size && tier.group_size > 1;
                                    const noun = isGroup ? `group${tier.remaining === 1 ? "" : "s"}` : "";
                                    return (
                                      <p className="text-xs font-semibold text-orange-500 mt-0.5">
                                        {tier.remaining} {noun ? `${noun} ` : ""}left
                                      </p>
                                    );
                                  })()
                                : null}
                            </div>
                            {isSelected && !unavailable && (
                              <div className="text-white p-1 rounded-full flex-shrink-0" style={{ backgroundColor: "var(--brand-indigo)" }}>
                                <Check className="h-3 w-3" />
                              </div>
                            )}
                            {soldOut && (
                              <span className="text-xs font-bold px-2 py-0.5 rounded-full flex-shrink-0"
                                style={{ border: "1px solid var(--card-border)", color: "var(--text-muted)" }}>
                                Sold Out
                              </span>
                            )}
                            {expired && !soldOut && (
                              <span className="text-xs font-bold px-2 py-0.5 rounded-full flex-shrink-0"
                                style={{ border: "1px solid rgba(255,183,0,0.4)", color: "var(--brand-gold)" }}>
                                Ended
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Quantity + form */}
                {(isLegacyEvent || selectedTier) && (
                  <>
                    {/* Quantity row */}
                    <div className="rounded-xl p-4" style={{ backgroundColor: "var(--surface-raised)", border: "1px solid var(--card-border)" }}>
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="block font-semibold" style={{ color: "var(--text-primary)" }}>
                            {selectedTier ? `${selectedTier.name} Ticket` : "Standard Ticket"}
                          </span>
                          <span className="text-xs" style={{ color: "var(--text-muted)" }}>
                            {finalPrice === 0 ? "Free" : bulkDiscountActive
                              ? <>
                                  <span className="line-through mr-1" style={{ opacity: 0.6 }}>₦{finalPrice.toLocaleString()}</span>
                                  ₦{effectiveUnitPrice.toLocaleString()} each
                                </>
                              : `₦${finalPrice.toLocaleString()} ${groupSize > 1 ? "per group" : "each"}`}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <button
                            onClick={() => { qtyDirRef.current = -1; setQuantity(q => Math.max(minQuantity, q - 1)); }}
                            aria-label="Fewer tickets"
                            className="fp-press h-9 w-9 rounded-full flex items-center justify-center hover:opacity-80"
                            style={{ border: "1px solid var(--card-border)", color: "var(--text-primary)", backgroundColor: "var(--card-bg)" }}>
                            <Minus className="h-4 w-4" />
                          </button>
                          <span className="text-xl font-bold w-6 text-center overflow-hidden tabular-nums" style={{ color: "var(--text-primary)" }}>
                            <span key={quantity} className={qtyDirRef.current > 0 ? "fp-roll-up" : qtyDirRef.current < 0 ? "fp-roll-down" : undefined}>{quantity}</span>
                          </span>
                          <button
                            aria-label="More tickets"
                            onClick={() => { qtyDirRef.current = 1; setQuantity(q => Math.min(isLegacyEvent ? Math.min(perOrderCap, legacyRemaining ?? perOrderCap) : Math.min(perOrderCap, selectedTier?.remaining ?? perOrderCap), q + 1)); }}
                            disabled={isLegacyEvent ? quantity >= (legacyRemaining ?? perOrderCap) : quantity >= Math.min(perOrderCap, selectedTier?.remaining ?? perOrderCap)}
                            className="fp-press h-9 w-9 rounded-full flex items-center justify-center hover:opacity-80 disabled:opacity-40"
                            style={{ border: "1px solid var(--card-border)", color: "var(--text-primary)", backgroundColor: "var(--card-bg)" }}>
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                      {selectedTier?.description && tiers.length <= 1 && (
                        <p className="text-xs mt-2" style={{ color: "var(--text-muted)" }}>{selectedTier.description}</p>
                      )}
                      {(() => {
                        const rem = isLegacyEvent ? legacyRemaining : selectedTier?.remaining;
                        if (!rem || rem > 10) return null;
                        const unit = groupSize > 1 ? "group" : "ticket";
                        return rem <= 0
                          ? <p className="text-xs font-semibold text-red-500 mt-2">This ticket type is sold out.</p>
                          : <p className="text-xs font-semibold text-orange-500 mt-2">Only {rem} {unit}{rem !== 1 ? "s" : ""} remaining!</p>;
                      })()}
                      {groupSize > 1 && (
                        <p className="text-xs font-semibold mt-2" style={{ color: "var(--brand-indigo)" }}>
                          You'll receive {quantity * groupSize} separate QR codes — one for each person in your group{quantity > 1 ? "s" : ""}.
                        </p>
                      )}
                      {isFlexibleGroup && (
                        <p className="text-xs font-semibold mt-2" style={{ color: "var(--brand-indigo)" }}>
                          Family/group ticket — minimum {minQuantity} tickets{quantity < minQuantity ? ` (add ${minQuantity - quantity} more)` : ""}.
                          {" "}{bulkDiscountActive
                            ? `🎉 ${selectedTier!.bulk_discount_percent}% discount applied for booking ${selectedTier!.bulk_discount_qty}+ tickets.`
                            : selectedTier?.bulk_discount_qty
                              ? ` Buy ${selectedTier.bulk_discount_qty} or more to get ${selectedTier.bulk_discount_percent}% off.`
                              : ""}
                        </p>
                      )}
                    </div>

                    {/* First / Last Name */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-sm font-medium block mb-1.5" style={labelStyle}>First Name</label>
                        <input type="text" placeholder="First name" value={firstName}
                          onChange={e => { setFirstName(e.target.value); if (nameError) setNameError(""); }}
                          onBlur={() => {
                            if (hasEmoji(firstName) || hasEmoji(lastName)) {
                              setNameError('Emoji aren\'t supported in your name — please remove it and use letters only.');
                            }
                          }}
                          className="w-full px-4 py-3 rounded-xl focus:outline-none focus:ring-2 transition"
                          style={{ ...inputStyle, border: nameError ? "1px solid #f87171" : inputStyle.border }} required />
                      </div>
                      <div>
                        <label className="text-sm font-medium block mb-1.5" style={labelStyle}>Last Name</label>
                        <input type="text" placeholder="Last name" value={lastName}
                          onChange={e => { setLastName(e.target.value); if (nameError) setNameError(""); }}
                          onBlur={() => {
                            if (hasEmoji(firstName) || hasEmoji(lastName)) {
                              setNameError('Emoji aren\'t supported in your name — please remove it and use letters only.');
                            }
                          }}
                          className="w-full px-4 py-3 rounded-xl focus:outline-none focus:ring-2 transition"
                          style={{ ...inputStyle, border: nameError ? "1px solid #f87171" : inputStyle.border }} required />
                      </div>
                    </div>
                    {nameError && <p className="text-red-500 text-xs -mt-2">{nameError}</p>}

                    {/* Gender - one per ticket, deliberately loud: some events
                        price by gender and door staff check the F/M on each ticket */}
                    <div className="rounded-xl p-4"
                      style={{ border: `2px solid ${allPicked ? "#16a34a" : "var(--brand-indigo)"}`, backgroundColor: allPicked ? "rgba(22,163,74,0.05)" : "rgba(72,0,130,0.05)", transition: "border-color 200ms ease, background-color 200ms ease" }}>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-display font-bold text-base" style={{ color: "var(--text-primary)" }}>
                            {attendeeCount > 1 ? "Gender for each ticket" : "Your gender"}
                          </p>
                          <p className="text-xs font-semibold mt-0.5" style={{ color: "var(--brand-indigo)" }}>
                            Printed in big bold letters on {attendeeCount > 1 ? "each" : "your"} ticket and checked at the door.
                          </p>
                        </div>
                        {/* Live count: tickets vs picks, always 1 for 1 */}
                        <span className="shrink-0 text-xs font-bold px-2.5 py-1 rounded-full tabular-nums"
                          aria-live="polite"
                          style={allPicked
                            ? { backgroundColor: "rgba(22,163,74,0.12)", color: "#16a34a" }
                            : { backgroundColor: "var(--surface-raised)", color: "var(--text-secondary)" }}>
                          {allPicked ? `✓ ${attendeeCount} of ${attendeeCount}` : `${pickedCount} of ${attendeeCount} picked`}
                        </span>
                      </div>

                      {attendeeCount > 1 && (
                        <>
                          {/* Tally strip: one slot per ticket, filled with that ticket's letter */}
                          <div className="mt-3 flex flex-wrap gap-1.5" aria-hidden="true">
                            {orderGenders.map((g, i) => {
                              const mark = genderMark(g);
                              return (
                                <span key={`${i}-${g}`}
                                  className={`${mark ? "fp-tally-fill " : ""}h-7 w-7 rounded-lg flex items-center justify-center font-display text-sm leading-none tabular-nums`}
                                  style={mark
                                    ? { backgroundColor: mark.color, color: "#fff" }
                                    : { border: "1.5px dashed var(--card-border)", color: "var(--text-muted)" }}>
                                  {mark ? mark.letter : i + 1}
                                </span>
                              );
                            })}
                          </div>
                          <div className="mt-2 flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-xs font-semibold tabular-nums" style={{ color: "var(--text-secondary)" }}>
                              <span style={{ color: "#2F6FE4" }}>{maleCount} M</span>
                              {" · "}
                              <span style={{ color: "#E0457B" }}>{femaleCount} F</span>
                              {!allPicked && <> · {attendeeCount - pickedCount} to pick</>}
                            </span>
                            <div className="flex gap-1.5">
                              {GENDERS.map(opt => (
                                <button key={opt} type="button" onClick={() => setAllGenders(opt)}
                                  className="fp-press text-xs font-semibold px-2.5 py-1 rounded-lg hover:opacity-80"
                                  style={{ border: "1px solid var(--card-border)", backgroundColor: "var(--card-bg)", color: "var(--text-primary)" }}>
                                  All {opt.toLowerCase()}
                                </button>
                              ))}
                            </div>
                          </div>
                        </>
                      )}

                      <div className="mt-3 space-y-2">
                        {orderGenders.map((g, i) => (
                          <div key={i} className="flex items-center gap-3 animate-fade-in">
                            {attendeeCount > 1 && (
                              <span className="text-xs font-bold w-[4.5rem] shrink-0" style={{ color: "var(--text-secondary)" }}>
                                {groupSize > 1
                                  ? <>Group {Math.floor(i / groupSize) + 1}<span className="block font-medium">Ticket {(i % groupSize) + 1}</span></>
                                  : <>Ticket {i + 1}</>}
                                {i === 0
                                  ? <span className="block font-medium" style={{ color: "var(--text-muted)" }}>(you)</span>
                                  : !g && <span className="block font-medium" style={{ color: "#c98200" }}>pick one</span>}
                              </span>
                            )}
                            <div className="grid grid-cols-2 gap-2 flex-1" role="radiogroup"
                              aria-label={attendeeCount > 1 ? `Gender for ticket ${i + 1}` : "Your gender"}>
                              {GENDERS.map(opt => {
                                const mark = genderMark(opt)!;
                                const selected = g === opt;
                                return (
                                  <button key={opt} type="button" role="radio" aria-checked={selected}
                                    onClick={() => setTicketGender(i, opt)}
                                    className="fp-press flex items-center justify-center gap-2 py-2.5 rounded-xl font-bold text-sm"
                                    style={selected
                                      ? { backgroundColor: mark.color, border: `2px solid ${mark.color}`, color: "#fff" }
                                      : { backgroundColor: "var(--card-bg)", border: "2px solid var(--card-border)", color: "var(--text-primary)" }}>
                                    <span className="font-display text-2xl leading-none" style={{ color: selected ? "#fff" : mark.color }}>
                                      {mark.letter}
                                    </span>
                                    {mark.word}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Email */}
                    <div>
                      <label className="text-sm font-medium block mb-1.5" style={labelStyle}>
                        Where should we send your ticket?
                      </label>
                      <input type="email" placeholder="Enter your email" value={email}
                        onChange={e => { setEmail(sanitizeEmail(e.target.value)); if (emailError) setEmailError(""); }}
                        onBlur={() => { if (email && !validateEmail(email)) setEmailError(/[^\x00-\x7F]/.test(email) ? UNDELIVERABLE_EMAIL_MESSAGE : "Please enter a valid email address"); }}
                        className="w-full px-4 py-3 rounded-xl focus:outline-none focus:ring-2 transition"
                        style={{ ...inputStyle, border: emailError ? "1px solid #f87171" : "1px solid var(--input-border)" }} />
                      {emailError && <p className="text-red-500 text-xs mt-1.5">{emailError}</p>}
                    </div>

                    {/* Discount code */}
                    {finalPrice > 0 && (
                      <div>
                        {applied ? (
                          <div className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5"
                            style={{ backgroundColor: "rgba(22,163,74,0.08)", border: "1px solid rgba(22,163,74,0.35)" }}>
                            <span className="text-sm font-semibold" style={{ color: "#16a34a" }}>
                              🏷️ {applied.code} · {applied.label}
                            </span>
                            <button type="button" onClick={removeCode}
                              className="fp-press text-xs font-semibold hover:opacity-70" style={{ color: "var(--text-secondary)" }}>
                              Remove
                            </button>
                          </div>
                        ) : !codeOpen ? (
                          <button type="button" onClick={() => setCodeOpen(true)}
                            className="fp-press text-sm font-semibold hover:opacity-80" style={{ color: "var(--brand-indigo)" }}>
                            Have a discount code?
                          </button>
                        ) : (
                          <>
                            <div className="flex gap-2">
                              <input type="text" placeholder="Enter code" value={codeInput} autoCapitalize="characters"
                                onChange={e => { setCodeInput(e.target.value.toUpperCase()); if (codeError) setCodeError(""); }}
                                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); applyCode(); } }}
                                className="flex-1 min-w-0 px-4 py-2.5 rounded-xl uppercase tracking-wider focus:outline-none focus:ring-2 transition"
                                style={{ ...inputStyle, border: codeError ? "1px solid #f87171" : inputStyle.border }} />
                              <button type="button" onClick={() => applyCode()} disabled={applyingCode}
                                className="fp-press px-4 rounded-xl text-sm font-bold text-white disabled:opacity-60"
                                style={{ backgroundColor: "var(--brand-indigo)" }}>
                                {applyingCode ? <Loader2 className="h-4 w-4 animate-spin" /> : "Apply"}
                              </button>
                            </div>
                            {codeError && <p className="text-red-500 text-xs mt-1.5">{codeError}</p>}
                          </>
                        )}
                      </div>
                    )}

                    {/* Price summary */}
                    <div style={{ borderTop: "1px solid var(--card-border)", paddingTop: "16px" }}>
                      {isFree ? (
                        <div className="flex justify-between items-center">
                          <span className="font-bold" style={{ color: "var(--text-primary)" }}>Total</span>
                          <span className="text-2xl font-bold text-green-500">Free</span>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex justify-between text-sm" style={{ color: "var(--text-muted)" }}>
                            <span>Subtotal</span><span>₦{(applied ? preCodeSubtotal : subtotal).toLocaleString()}</span>
                          </div>
                          {applied && codeSavings > 0 && (
                            <div className="flex justify-between text-sm font-semibold" style={{ color: "#16a34a" }}>
                              <span>Discount ({applied.code})</span><span>−₦{codeSavings.toLocaleString()}</span>
                            </div>
                          )}
                          <div className="flex justify-between text-sm" style={{ color: "var(--text-muted)" }}>
                            <span>Service Fee (5%)</span><span>₦{fee.toLocaleString()}</span>
                          </div>
                          <div className="flex justify-between items-center pt-2" style={{ borderTop: "1px solid var(--card-border)" }}>
                            <span className="font-bold" style={{ color: "var(--text-primary)" }}>Total</span>
                            <span className="text-2xl font-bold" style={{ color: "var(--brand-indigo)" }}>
                              ₦{totalAmount.toLocaleString()}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Action button */}
                    <div className="pb-2">
                      {isSaving ? (
                        <button disabled
                          className="w-full text-white py-4 rounded-xl font-bold text-lg flex items-center justify-center gap-2 opacity-70"
                          style={{ backgroundColor: "var(--brand-indigo)" }}>
                          <Loader2 className="h-5 w-5 animate-spin" /> Processing...
                        </button>
                      ) : isFree ? (
                        <button onClick={handleClaimFree} disabled={!canProceed}
                          className="fp-press w-full text-white py-4 rounded-xl font-bold text-lg hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
                          style={{ backgroundColor: "var(--brand-indigo)" }}>
                          Claim Free Ticket
                        </button>
                      ) : (
                        <button onClick={handlePay} disabled={!canProceed || isReserving}
                          className="fp-press w-full text-white py-4 rounded-xl font-bold text-lg hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                          style={{ backgroundColor: "var(--brand-indigo)" }}>
                          {isReserving
                            ? <><Loader2 className="h-5 w-5 animate-spin" /> Reserving your ticket...</>
                            : `Pay ₦${totalAmount.toLocaleString()}`}
                        </button>
                      )}
                    </div>
                  </>
                )}

                {!isLegacyEvent && !selectedTier && tiers.length > 0 && (
                  <p className="text-center text-sm pb-2" style={{ color: "var(--text-muted)" }}>
                    Please select a ticket type to continue.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
