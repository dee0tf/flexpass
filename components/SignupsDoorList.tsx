"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "@/lib/supabase";
import { Loader2, Search, CheckCircle2, AlertCircle, QrCode, X, Ticket } from "lucide-react";

type SignupRow = {
  name: string;
  email: string;
  phone: string | null;
  created_at: string;
  entered_at: string | null;
  hasTicket: boolean;
};

// Always the live site, so the QR works from any build.
const SITE_URL = "https://www.flexpasshq.com";
const POLL_MS = 10_000;
const CONFIRM_MS = 4_000;

/**
 * Venue sign-ups at the door: show the sign-up QR for a guest to scan, and
 * find people who signed up and mark them entered (tap twice).
 * Host/admin: session token. Door staff: the event's access code.
 */
export default function SignupsDoorList({ eventId, scanCode, onEnteredCount }: {
  eventId: string;
  scanCode?: string;
  /** Sign-ups let in from this list (ticket holders excluded: they count as tickets). */
  onEnteredCount?: (n: number) => void;
}) {
  const [rows, setRows] = useState<SignupRow[]>([]);
  const [loadedFor, setLoadedFor] = useState("");
  const [loadError, setLoadError] = useState("");
  const [tab, setTab] = useState<"out" | "in">("out");
  const [query, setQuery] = useState("");
  const [armed, setArmed] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [showQr, setShowQr] = useState(false);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const joinUrl = `${SITE_URL}/join/${eventId}`;
  const loading = loadedFor !== eventId;

  const call = useCallback(async (extra: Record<string, string> = {}) => {
    let auth: Record<string, string> = {};
    if (!scanCode) {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("You're signed out. Sign in again.");
      auth = { Authorization: `Bearer ${session.access_token}` };
    }
    const res = await fetch("/api/checkin/signups", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ eventId, ...(scanCode ? { scanCode } : {}), ...extra }),
    });
    const data = await res.json();
    return { res, data };
  }, [eventId, scanCode]);

  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const { res, data } = await call();
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Couldn't load the sign-up list");
        setRows(data.signups); setLoadedFor(eventId); setLoadError("");
      } catch (e) {
        if (!cancelled) { setLoadedFor(eventId); setLoadError(e instanceof Error ? e.message : "Couldn't load the sign-up list"); }
      }
    };
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [eventId, call]);

  useEffect(() => () => { if (armTimer.current) clearTimeout(armTimer.current); }, []);

  const entered = useMemo(
    () => rows.filter(r => r.entered_at).sort((a, b) => (b.entered_at || "").localeCompare(a.entered_at || "")),
    [rows]
  );
  const notIn = useMemo(() => rows.filter(r => !r.entered_at), [rows]);
  const enteredCount = useMemo(() => rows.filter(r => r.entered_at && !r.hasTicket).length, [rows]);
  useEffect(() => { onEnteredCount?.(enteredCount); }, [enteredCount, onEnteredCount]);

  const q = query.trim().toLowerCase();
  const matches = (r: SignupRow) =>
    !q || r.name.toLowerCase().includes(q) || r.email.toLowerCase().includes(q) || (r.phone || "").includes(q);
  const list = (tab === "out" ? notIn : entered).filter(matches);

  const markEntered = (email: string, at: string) =>
    setRows(prev => prev.map(r => r.email === email ? { ...r, entered_at: at } : r));

  const enter = async (r: SignupRow) => {
    if (busy) return;
    if (armed !== r.email) {
      setArmed(r.email);
      if (armTimer.current) clearTimeout(armTimer.current);
      armTimer.current = setTimeout(() => setArmed(""), CONFIRM_MS);
      return;
    }
    setArmed("");
    setBusy(r.email);
    setNotice(null);
    try {
      const { res, data } = await call({ enterEmail: r.email });
      if (res.ok && data.ok) {
        markEntered(r.email, data.enteredAt || new Date().toISOString());
        setNotice({ ok: true, text: `${r.name} is in` });
        if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(150);
      } else if (data.code === "already_entered") {
        markEntered(r.email, data.enteredAt || new Date().toISOString());
        setNotice({ ok: false, text: `${r.name} was already let in${data.enteredAt ? ` at ${fmtTime(data.enteredAt)}` : ""}.` });
      } else {
        setNotice({ ok: false, text: data.error || "Couldn't mark them entered. Try again." });
      }
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : "Couldn't reach the server. Check your connection." });
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4">
      <button onClick={() => setShowQr(true)}
        className="w-full py-3 rounded-xl font-bold text-sm text-white flex items-center justify-center gap-2 hover:opacity-90 transition"
        style={{ backgroundColor: "var(--brand-indigo)" }}>
        <QrCode size={16} /> Show sign-up QR
      </button>

      {loading ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-6 w-6 animate-spin" style={{ color: "var(--brand-indigo)" }} />
        </div>
      ) : loadError ? (
        <p className="flex items-center gap-2 text-sm text-red-500 bg-red-500/10 rounded-xl px-4 py-3">
          <AlertCircle size={15} className="shrink-0" /> {loadError}
        </p>
      ) : rows.length === 0 ? (
        <p className="py-4 text-center text-sm" style={{ color: "var(--text-muted)" }}>
          No one has signed up yet. Tap <b>Show sign-up QR</b> and let guests scan it.
        </p>
      ) : (
        <>
          <div className="flex rounded-xl overflow-hidden" style={{ border: "1px solid var(--card-border)" }}>
            {([["out", `Not in (${notIn.length})`], ["in", `Entered (${entered.length})`]] as const).map(([key, label]) => (
              <button key={key} onClick={() => { setTab(key); setArmed(""); }}
                className="flex-1 py-2 text-xs font-semibold transition"
                style={{
                  backgroundColor: tab === key ? "var(--brand-indigo)" : "transparent",
                  color: tab === key ? "#fff" : "var(--text-secondary)",
                }}>
                {label}
              </button>
            ))}
          </div>

          {tab === "out" && (
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              Ask for their name, check it matches, and tap <b>Let in</b> twice.
            </p>
          )}

          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }} />
            <input value={query} onChange={e => { setQuery(e.target.value); setArmed(""); }}
              placeholder="Search name, email or phone"
              className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm"
              style={{ backgroundColor: "var(--background)", border: "1px solid var(--card-border)", color: "var(--text-primary)" }} />
          </div>

          {notice && (
            <p className={`flex items-start gap-2 text-sm rounded-xl px-3 py-2.5 ${notice.ok ? "" : "text-red-500 bg-red-500/10"}`}
              style={notice.ok ? { color: "#16a34a", backgroundColor: "rgba(22,163,74,0.1)" } : undefined}>
              {notice.ok ? <CheckCircle2 size={15} className="shrink-0 mt-0.5" /> : <AlertCircle size={15} className="shrink-0 mt-0.5" />}
              {notice.text}
            </p>
          )}

          <ul className="max-h-96 overflow-y-auto divide-y" style={{ borderColor: "var(--card-border)" }}>
            {list.length === 0 ? (
              <li className="py-6 text-center text-sm" style={{ color: "var(--text-muted)" }}>
                {q ? "No matches. Check the spelling, or try their email or phone." : tab === "out" ? "Everyone on the list is in! 🎉" : "No one has been let in yet."}
              </li>
            ) : list.map(r => (
              <li key={r.email} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
                    <span className="truncate">{r.name}</span>
                    {r.hasTicket && (
                      <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md"
                        style={{ backgroundColor: "rgba(255,183,0,0.15)", color: "#b45309" }}>
                        <Ticket size={10} /> Has ticket
                      </span>
                    )}
                  </p>
                  <p className="text-xs truncate" style={{ color: "var(--text-muted)" }}>
                    {r.email}{r.phone ? ` · ${r.phone}` : ""}
                  </p>
                </div>
                {r.entered_at ? (
                  <span className="text-xs shrink-0 font-semibold" style={{ color: "#16a34a" }}>{fmtTime(r.entered_at)}</span>
                ) : r.hasTicket ? (
                  <span className="text-xs shrink-0 text-right leading-tight" style={{ color: "var(--text-muted)" }}>
                    Scan their<br />ticket
                  </span>
                ) : (
                  <button onClick={() => enter(r)} disabled={!!busy}
                    className="shrink-0 min-w-[92px] px-3 py-2 rounded-xl text-xs font-bold text-white transition disabled:opacity-50 flex items-center justify-center"
                    style={{ backgroundColor: armed === r.email ? "#16a34a" : "var(--brand-indigo)" }}>
                    {busy === r.email ? <Loader2 size={14} className="animate-spin" /> : armed === r.email ? "Tap to confirm" : "Let in"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {showQr && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center p-6 bg-white" onClick={() => setShowQr(false)}>
          <button onClick={() => setShowQr(false)} aria-label="Close"
            className="absolute top-4 right-4 h-11 w-11 rounded-full flex items-center justify-center bg-black/5 text-black">
            <X size={22} />
          </button>
          <p className="text-2xl font-bold text-black mb-1 text-center">Scan to sign up</p>
          <p className="text-sm text-gray-600 mb-6 text-center">Point your phone camera at the code</p>
          <div className="w-full max-w-[360px] aspect-square">
            <QRCodeSVG value={joinUrl} level="M" marginSize={2} style={{ width: "100%", height: "100%" }} />
          </div>
          <p className="text-xs text-gray-500 mt-6 text-center break-all">{joinUrl}</p>
          <p className="text-xs text-gray-400 mt-2">Tap anywhere to go back</p>
        </div>
      )}
    </div>
  );
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
