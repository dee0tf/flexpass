"use client";

import { useState, use, useEffect, useMemo } from "react";
import { supabase } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import { Loader2, Send, ArrowLeft, Users, CheckCircle2, AlertTriangle, MailCheck } from "lucide-react";
import Link from "next/link";

type TierAudience = { key: string; name: string; attendees: number; members: number[] };

export default function EmailAttendeesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: eventId } = use(params);
  const router = useRouter();
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ sent: number; failed: number; total: number } | null>(null);
  const [testSentTo, setTestSentTo] = useState("");
  const [error, setError] = useState("");
  const [tiers, setTiers] = useState<TierAudience[] | null>(null);
  const [tiersError, setTiersError] = useState("");
  // Selected tier keys. Starts as every tier once they load.
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Load ticket tiers with attendee counts for the "Send to" picker.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { router.push("/login"); return; }
      try {
        const res = await fetch(`/api/send-event-email?eventId=${encodeURIComponent(eventId)}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) { setTiersError(data.error || "Couldn't load ticket types"); return; }
        setTiers(data.tiers);
        setSelected(new Set((data.tiers as TierAudience[]).map(t => t.key)));
      } catch {
        if (!cancelled) setTiersError("Couldn't load ticket types. Refresh to try again.");
      }
    })();
    return () => { cancelled = true; };
  }, [eventId, router]);

  const allSelected = !!tiers && tiers.length > 0 && selected.size === tiers.length;
  // Exact head count for the current selection: someone holding tickets in
  // two selected tiers is one recipient.
  const recipientCount = useMemo(() => {
    if (!tiers) return 0;
    const people = new Set<number>();
    for (const t of tiers) if (selected.has(t.key)) t.members.forEach(m => people.add(m));
    return people.size;
  }, [tiers, selected]);

  const toggleTier = (key: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };
  const toggleAll = () => setSelected(allSelected || !tiers ? new Set() : new Set(tiers.map(t => t.key)));

  const handleSend = async (test = false) => {
    if (!subject.trim() || !message.trim()) {
      setError("Subject and message are required.");
      return;
    }
    if (!test && recipientCount === 0) {
      setError("Choose at least one ticket type with attendees.");
      return;
    }
    if (test) setTesting(true); else setSending(true);
    setError("");
    setTestSentTo("");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { router.push("/login"); return; }

      const res = await fetch("/api/send-event-email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        // Every tier selected = send to all (no filter), so tickets in a tier
        // created after the page loaded still get the email.
        body: JSON.stringify({ eventId, subject, message, test, tierKeys: allSelected ? [] : [...selected] }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || "Failed to send"); return; }
      if (test) setTestSentTo(data.sentTo);
      else setResult(data);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSending(false);
      setTesting(false);
    }
  };
  const busy = sending || testing;

  if (result) {
    return (
      <div className="max-w-lg mx-auto mt-10">
        <div className="rounded-2xl p-8 text-center" style={{ backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)" }}>
          <div className="h-16 w-16 rounded-full flex items-center justify-center mx-auto mb-5"
            style={{ backgroundColor: "rgba(72,0,130,0.1)" }}>
            <CheckCircle2 className="h-8 w-8" style={{ color: "var(--brand-indigo)" }} />
          </div>
          <h2 className="font-display text-2xl font-bold mb-2 text-theme">Email Sent!</h2>
          <p className="text-theme-2 text-sm mb-6">
            Successfully delivered to <strong>{result.sent}</strong> of <strong>{result.total}</strong> attendees.
            {result.failed > 0 && ` ${result.failed} failed.`}
          </p>
          <div className="flex gap-3">
            <button
              onClick={() => { setResult(null); setSubject(""); setMessage(""); }}
              className="flex-1 py-3 rounded-xl font-semibold text-sm transition hover:opacity-80"
              style={{ backgroundColor: "var(--surface-raised)", color: "var(--text-secondary)" }}
            >
              Send Another
            </button>
            <Link
              href={`/dashboard/events/${eventId}/edit`}
              className="flex-1 py-3 rounded-xl font-bold text-sm text-white text-center transition hover:opacity-90"
              style={{ backgroundColor: "var(--brand-indigo)" }}
            >
              Back to Event
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto">
      <div className="flex items-center gap-3 mb-6">
        <Link href={`/dashboard/events/${eventId}/edit`}
          className="p-2 rounded-xl transition hover:opacity-70"
          style={{ backgroundColor: "var(--surface-raised)", color: "var(--text-secondary)" }}
        >
          <ArrowLeft size={18} />
        </Link>
        <div>
          <h1 className="text-xl font-bold text-theme">Email Attendees</h1>
          <p className="text-xs text-theme-2 mt-0.5">Send a message to everyone who has a ticket for this event</p>
        </div>
      </div>

      <div className="rounded-2xl overflow-hidden" style={{ backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)" }}>
        <div className="px-6 py-4 flex items-center gap-2" style={{ borderBottom: "1px solid var(--card-border)", backgroundColor: "var(--surface-raised)" }}>
          <Users size={15} style={{ color: "var(--brand-lavender)" }} />
          <span className="text-sm font-medium text-theme-2">
            {!tiers ? "Loading attendees…"
              : allSelected ? `All ${recipientCount} ticket holder${recipientCount === 1 ? "" : "s"} will receive this email`
              : `${recipientCount} ticket holder${recipientCount === 1 ? "" : "s"} in the selected ticket types will receive this email`}
          </span>
        </div>

        <div className="p-6 space-y-5">
          <div>
            <label className="block text-sm font-semibold mb-2 text-theme">Send to</label>
            {tiersError ? (
              <p className="text-sm text-red-500">{tiersError}</p>
            ) : !tiers ? (
              <div className="flex items-center gap-2 text-sm text-theme-2"><Loader2 size={14} className="animate-spin" /> Loading ticket types…</div>
            ) : tiers.length === 0 ? (
              <p className="text-sm text-theme-2">No ticket types yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {tiers.length > 1 && (
                  <button type="button" onClick={toggleAll} aria-pressed={allSelected}
                    className="px-3.5 py-2 rounded-full text-sm font-semibold transition"
                    style={allSelected
                      ? { backgroundColor: "var(--brand-indigo)", color: "#fff", border: "1px solid var(--brand-indigo)" }
                      : { backgroundColor: "var(--surface-raised)", color: "var(--text-secondary)", border: "1px solid var(--card-border)" }}>
                    All ticket types
                  </button>
                )}
                {tiers.map(t => {
                  const on = selected.has(t.key);
                  return (
                    <button key={t.key} type="button" onClick={() => toggleTier(t.key)} aria-pressed={on}
                      className="px-3.5 py-2 rounded-full text-sm font-medium transition flex items-center gap-1.5"
                      style={on
                        ? { backgroundColor: "rgba(72,0,130,0.12)", color: "var(--text-primary)", border: "1px solid var(--brand-indigo)" }
                        : { backgroundColor: "var(--surface-raised)", color: "var(--text-secondary)", border: "1px solid var(--card-border)" }}>
                      {on && <CheckCircle2 size={14} style={{ color: "var(--brand-indigo)" }} />}
                      {t.name}
                      <span className="text-xs opacity-70">({t.attendees})</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div>
            <label className="block text-sm font-semibold mb-2 text-theme">Subject</label>
            <input
              type="text"
              value={subject}
              onChange={e => setSubject(e.target.value)}
              placeholder="e.g. Important update about your ticket"
              maxLength={120}
              className="w-full px-4 py-3 rounded-xl text-sm focus:outline-none focus:ring-2 transition"
              style={{ backgroundColor: "var(--input-bg)", border: "1px solid var(--input-border)", color: "var(--text-primary)" }}
            />
            <p className="text-xs mt-1 text-right text-theme-2">{subject.length}/120</p>
          </div>

          <div>
            <label className="block text-sm font-semibold mb-2 text-theme">Message</label>
            <textarea
              value={message}
              onChange={e => setMessage(e.target.value)}
              placeholder="Write your message to attendees here. Let them know about venue changes, schedule updates, what to bring, or any other important details."
              rows={7}
              maxLength={2000}
              className="w-full px-4 py-3 rounded-xl text-sm focus:outline-none focus:ring-2 transition resize-none"
              style={{ backgroundColor: "var(--input-bg)", border: "1px solid var(--input-border)", color: "var(--text-primary)" }}
            />
            <p className="text-xs mt-1 text-right text-theme-2">{message.length}/2000</p>
          </div>

          {error && (
            <div className="flex items-center gap-2 text-sm text-red-500 bg-red-500/10 rounded-xl px-4 py-3">
              <AlertTriangle size={15} /> {error}
            </div>
          )}

          {testSentTo && (
            <div className="flex items-start gap-2 text-sm rounded-xl px-4 py-3"
              style={{ backgroundColor: "rgba(72,0,130,0.08)", color: "var(--text-primary)" }}>
              <MailCheck size={16} className="mt-0.5 shrink-0" style={{ color: "var(--brand-indigo)" }} />
              <span>
                Test sent to <strong>{testSentTo}</strong>. Check your inbox (and spam folder) to see how it looks.
                Happy with it? Send it to all attendees below.
              </span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              onClick={() => handleSend(true)}
              disabled={busy || !subject.trim() || !message.trim()}
              className="sm:w-auto w-full px-5 py-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed"
              style={{ backgroundColor: "var(--surface-raised)", color: "var(--text-primary)", border: "1px solid var(--card-border)" }}
            >
              {testing ? <Loader2 size={16} className="animate-spin" /> : <MailCheck size={16} />}
              {testing ? "Sending test…" : "Send test to me"}
            </button>
            <button
              onClick={() => handleSend(false)}
              disabled={busy || !subject.trim() || !message.trim() || !tiers || recipientCount === 0}
              className="flex-1 py-4 rounded-xl font-bold text-white flex items-center justify-center gap-2 transition hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
              style={{ backgroundColor: "var(--brand-indigo)" }}
            >
              {sending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
              {sending ? "Sending…"
                : allSelected ? `Send to All ${recipientCount} Attendees`
                : `Send to ${recipientCount} Attendee${recipientCount === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
