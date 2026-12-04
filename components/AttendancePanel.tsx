"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { Loader2, UserCheck, UserX, Users, Search, Radio, CheckCircle2, AlertCircle } from "lucide-react";
import type { CheckInEvent } from "@/components/CheckInScanner";
import SignupsDoorList from "@/components/SignupsDoorList";

type AttendeeRow = {
  id: string;
  user_name: string | null;
  user_email: string;
  tier_name: string | null;
  status: string;
  checked_in_at: string | null;
};

// Tickets held by the same person (e.g. a teacher holding a school's batch)
// are shown as one line with a count, admitted one ticket at a time.
type Group = { key: string; name: string; email: string; tier: string; ids: string[] };

// Door-staff phones have no Supabase session, so they can't use realtime;
// they refresh the list on this interval instead.
const POLL_MS = 10_000;
// A first tap arms the button; it must be tapped again within this window.
const CONFIRM_MS = 4_000;

const isIn = (r: AttendeeRow) => r.status === "scanned" || !!r.checked_in_at;

// The event a host most likely wants to watch: one happening today/next,
// else the most recent past one. `events` comes in date-descending order.
function defaultEventId(events: CheckInEvent[]): string {
  if (events.length === 0) return "";
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const upcoming = events.filter(e => new Date(e.date) >= startOfToday);
  return (upcoming.length ? upcoming[upcoming.length - 1] : events[0]).id;
}

/**
 * Live attendance for one event: how many ticket holders are in vs. not yet,
 * and who. Guests without a phone can be admitted from the "Not yet" list:
 * search their name, tap Admit twice. That goes through /api/checkin like a
 * scan, so the ticket is still single-use.
 *
 * Host/admin (no `scanCode`): reads tickets directly, updates over realtime.
 * Door staff (`scanCode`): reads via /api/checkin/attendees, polls.
 */
export default function AttendancePanel({ events, scanCode }: { events: CheckInEvent[]; scanCode?: string }) {
  const [pickedId, setPickedId] = useState("");
  const [rows, setRows] = useState<AttendeeRow[]>([]);
  const [loadedFor, setLoadedFor] = useState("");
  const [loadError, setLoadError] = useState("");
  const [tab, setTab] = useState<"in" | "out">("out");
  const [view, setView] = useState<"tickets" | "signups">("tickets");
  const [signupsIn, setSignupsIn] = useState(0);
  const [query, setQuery] = useState("");
  const [armed, setArmed] = useState("");      // group key awaiting the confirming tap
  const [admitting, setAdmitting] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const eventId = pickedId || defaultEventId(events);
  const loading = loadedFor !== eventId;

  const loadViaApi = useCallback(async (id: string) => {
    const res = await fetch("/api/checkin/attendees", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId: id, scanCode }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Couldn't load the guest list");
    return data.attendees as AttendeeRow[];
  }, [scanCode]);

  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;

    if (scanCode) {
      const refresh = async () => {
        try {
          const list = await loadViaApi(eventId);
          if (!cancelled) { setRows(list); setLoadedFor(eventId); setLoadError(""); }
        } catch (e) {
          if (!cancelled) { setLoadedFor(eventId); setLoadError(e instanceof Error ? e.message : "Couldn't load the guest list"); }
        }
      };
      refresh();
      const timer = setInterval(refresh, POLL_MS);
      return () => { cancelled = true; clearInterval(timer); };
    }

    (async () => {
      const { data } = await fetchAllRows<AttendeeRow>((from, to) => supabase
        .from("tickets")
        .select("id, user_name, user_email, tier_name, status, checked_in_at")
        .eq("event_id", eventId)
        .in("status", ["valid", "scanned"])
        .order("id")
        .range(from, to));
      if (!cancelled) { setRows(data); setLoadedFor(eventId); }
    })();

    const channel = supabase
      .channel(`attendance-${eventId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tickets", filter: `event_id=eq.${eventId}` },
        (payload) => {
          const t = payload.new as AttendeeRow & { event_id: string };
          if (!t?.id) return;
          setRows(prev => {
            const rest = prev.filter(r => r.id !== t.id);
            return t.status === "valid" || t.status === "scanned" ? [...rest, t] : rest;
          });
        }
      )
      .subscribe();

    return () => { cancelled = true; supabase.removeChannel(channel); };
  }, [eventId, scanCode, loadViaApi]);

  useEffect(() => () => { if (armTimer.current) clearTimeout(armTimer.current); }, []);

  const checkedIn = useMemo(
    () => rows.filter(isIn).sort((a, b) => (b.checked_in_at || "").localeCompare(a.checked_in_at || "")),
    [rows]
  );
  const notInGroups = useMemo(() => {
    const groups = new Map<string, Group>();
    for (const r of rows) {
      if (isIn(r)) continue;
      const name = (r.user_name || "").trim();
      const tier = r.tier_name || "Standard";
      const key = `${r.user_email.toLowerCase()}|${name.toLowerCase()}|${tier}`;
      const g = groups.get(key) ?? { key, name, email: r.user_email, tier, ids: [] };
      g.ids.push(r.id);
      groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
  }, [rows]);
  const notInCount = rows.length - checkedIn.length;
  const total = rows.length;
  const pct = total ? Math.round((checkedIn.length / total) * 100) : 0;

  const q = query.trim().toLowerCase();
  const matches = (name: string, email: string) => !q || name.toLowerCase().includes(q) || email.toLowerCase().includes(q);
  const inList = checkedIn.filter(r => matches(r.user_name || "", r.user_email));
  const outList = notInGroups.filter(g => matches(g.name, g.email));

  const markIn = (id: string, at: string) =>
    setRows(prev => prev.map(r => r.id === id ? { ...r, status: "scanned", checked_in_at: at } : r));

  const admit = async (g: Group) => {
    if (admitting) return;
    if (armed !== g.key) {
      setArmed(g.key);
      if (armTimer.current) clearTimeout(armTimer.current);
      armTimer.current = setTimeout(() => setArmed(""), CONFIRM_MS);
      return;
    }
    setArmed("");
    setAdmitting(g.key);
    setNotice(null);
    const label = g.name || g.email;
    try {
      let auth: Record<string, string> = {};
      let body: Record<string, string> = { ticketId: g.ids[0], eventId };
      if (scanCode) {
        body = { ...body, scanCode };
      } else {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) { setNotice({ ok: false, text: "You're signed out. Sign in again to admit guests." }); return; }
        auth = { Authorization: `Bearer ${session.access_token}` };
      }
      const res = await fetch("/api/checkin", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.ok && data.valid) {
        markIn(g.ids[0], data.checkedInAt || new Date().toISOString());
        const left = g.ids.length - 1;
        setNotice({ ok: true, text: `Admitted ${label}${g.ids.length > 1 ? ` (${left} ticket${left === 1 ? "" : "s"} left)` : ""}` });
        if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(150);
      } else if (data.code === "already_checked_in") {
        // Another door got to this ticket first; show it as in and let them retry.
        markIn(g.ids[0], data.checkedInAt || new Date().toISOString());
        setNotice({ ok: false, text: `That ticket for ${label} was just admitted at another door. Tap Admit again if they have more.` });
      } else {
        setNotice({ ok: false, text: data.reason || data.error || "Couldn't admit. Try again." });
      }
    } catch {
      setNotice({ ok: false, text: "Couldn't reach the server. Check your connection and try again." });
    } finally {
      setAdmitting("");
    }
  };

  if (events.length === 0) return null;

  return (
    <div className="max-w-lg mx-auto mb-6 rounded-2xl p-5 space-y-4"
      style={{ backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)" }}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-bold text-theme">Guest list</h2>
        <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: "#16a34a" }}>
          <Radio size={12} className="animate-pulse" /> Live
        </span>
      </div>

      {events.length > 1 && (
        <select
          value={eventId}
          onChange={e => { setPickedId(e.target.value); setQuery(""); setNotice(null); }}
          className="w-full p-3 rounded-xl text-sm"
          style={{ backgroundColor: "var(--background)", border: "1px solid var(--card-border)", color: "var(--text-primary)" }}
        >
          {events.map(ev => (
            <option key={ev.id} value={ev.id}>
              {ev.title} — {new Date(ev.date).toLocaleDateString()}
            </option>
          ))}
        </select>
      )}

      {!loading && !loadError && (
        <div className="flex items-baseline justify-between gap-3 rounded-xl px-4 py-3" style={{ backgroundColor: "rgba(22,163,74,0.08)" }}>
          <span className="text-sm font-semibold" style={{ color: "var(--text-secondary)" }}>In the venue</span>
          <span className="text-right">
            <span className="text-2xl font-bold" style={{ color: "#16a34a" }}>{(checkedIn.length + signupsIn).toLocaleString()}</span>
            <span className="block text-[11px]" style={{ color: "var(--text-muted)" }}>
              {checkedIn.length.toLocaleString()} ticket{checkedIn.length === 1 ? "" : "s"} · {signupsIn.toLocaleString()} venue sign-up{signupsIn === 1 ? "" : "s"}
            </span>
          </span>
        </div>
      )}

      <div className="flex gap-1 p-1 rounded-xl" style={{ backgroundColor: "var(--background)", border: "1px solid var(--card-border)" }}>
        {([["tickets", "Ticket holders"], ["signups", "Venue sign-ups"]] as const).map(([key, label]) => (
          <button key={key} onClick={() => { setView(key); setArmed(""); setNotice(null); }}
            className="flex-1 py-2 rounded-lg text-sm font-semibold transition"
            style={view === key
              ? { backgroundColor: "var(--brand-indigo)", color: "#fff" }
              : { color: "var(--text-muted)", backgroundColor: "transparent" }}>
            {label}
          </button>
        ))}
      </div>

      {/* Stays mounted on the Ticket holders view so "In the venue" keeps counting sign-ups. */}
      {eventId && (
        <div className={view === "signups" ? "" : "hidden"}>
          <SignupsDoorList key={eventId} eventId={eventId} scanCode={scanCode} onEnteredCount={setSignupsIn} />
        </div>
      )}

      {view === "signups" ? null : loading ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-6 w-6 animate-spin" style={{ color: "var(--brand-indigo)" }} />
        </div>
      ) : loadError ? (
        <p className="flex items-center gap-2 text-sm text-red-500 bg-red-500/10 rounded-xl px-4 py-3">
          <AlertCircle size={15} className="shrink-0" /> {loadError}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              { label: "Checked in", value: checkedIn.length, color: "#16a34a", icon: UserCheck },
              { label: "Not yet",    value: notInCount,       color: "#d97706", icon: UserX },
              { label: "Total",      value: total,            color: "var(--brand-indigo)", icon: Users },
            ].map(s => (
              <div key={s.label} className="rounded-xl py-3" style={{ backgroundColor: "var(--background)" }}>
                <s.icon size={16} className="mx-auto mb-1" style={{ color: s.color }} />
                <p className="text-xl font-bold" style={{ color: s.color }}>{s.value.toLocaleString()}</p>
                <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>{s.label}</p>
              </div>
            ))}
          </div>

          <div>
            <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: "var(--background)" }}>
              <div className="h-full rounded-full transition-all duration-500"
                style={{ width: `${pct}%`, backgroundColor: "#16a34a" }} />
            </div>
            <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>{pct}% of ticket holders have arrived</p>
          </div>

          {total > 0 && (
            <>
              <div className="flex rounded-xl overflow-hidden" style={{ border: "1px solid var(--card-border)" }}>
                {([["out", `Not yet (${notInCount})`], ["in", `Checked in (${checkedIn.length})`]] as const).map(([key, label]) => (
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
                  No phone? Ask for their name, find it here and tap <b>Admit</b> twice.
                </p>
              )}

              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }} />
                <input
                  value={query}
                  onChange={e => { setQuery(e.target.value); setArmed(""); }}
                  placeholder="Search name or email"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm"
                  style={{ backgroundColor: "var(--background)", border: "1px solid var(--card-border)", color: "var(--text-primary)" }}
                />
              </div>

              {notice && (
                <p className={`flex items-start gap-2 text-sm rounded-xl px-3 py-2.5 ${notice.ok ? "" : "text-red-500 bg-red-500/10"}`}
                  style={notice.ok ? { color: "#16a34a", backgroundColor: "rgba(22,163,74,0.1)" } : undefined}>
                  {notice.ok ? <CheckCircle2 size={15} className="shrink-0 mt-0.5" /> : <AlertCircle size={15} className="shrink-0 mt-0.5" />}
                  {notice.text}
                </p>
              )}

              <ul className="max-h-96 overflow-y-auto divide-y" style={{ borderColor: "var(--card-border)" }}>
                {tab === "out" ? (
                  outList.length === 0 ? (
                    <li className="py-6 text-center text-sm" style={{ color: "var(--text-muted)" }}>
                      {q ? "No matches. Check the spelling, or try their email." : "Everyone is in! 🎉"}
                    </li>
                  ) : outList.map(g => {
                    const isArmed = armed === g.key;
                    const busy = admitting === g.key;
                    return (
                      <li key={g.key} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate" style={{ color: "var(--text-primary)" }}>
                            {g.name || g.email}
                            {g.ids.length > 1 && (
                              <span className="ml-2 text-xs font-bold px-1.5 py-0.5 rounded-md"
                                style={{ backgroundColor: "rgba(72,0,130,0.1)", color: "var(--brand-indigo)" }}>
                                {g.ids.length} tickets
                              </span>
                            )}
                          </p>
                          <p className="text-xs truncate" style={{ color: "var(--text-muted)" }}>
                            {g.tier}{g.name ? ` · ${g.email}` : ""}
                          </p>
                        </div>
                        <button
                          onClick={() => admit(g)}
                          disabled={!!admitting}
                          className="shrink-0 min-w-[92px] px-3 py-2 rounded-xl text-xs font-bold text-white transition disabled:opacity-50 flex items-center justify-center"
                          style={{ backgroundColor: isArmed ? "#16a34a" : "var(--brand-indigo)" }}>
                          {busy ? <Loader2 size={14} className="animate-spin" />
                            : isArmed ? "Tap to confirm"
                            : g.ids.length > 1 ? "Admit 1" : "Admit"}
                        </button>
                      </li>
                    );
                  })
                ) : (
                  inList.length === 0 ? (
                    <li className="py-6 text-center text-sm" style={{ color: "var(--text-muted)" }}>
                      {q ? "No matches." : "No one has checked in yet."}
                    </li>
                  ) : inList.map(r => (
                    <li key={r.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate" style={{ color: "var(--text-primary)" }}>
                          {r.user_name || r.user_email}
                        </p>
                        <p className="text-xs truncate" style={{ color: "var(--text-muted)" }}>
                          {r.tier_name || "Standard"}{r.user_name ? ` · ${r.user_email}` : ""}
                        </p>
                      </div>
                      {r.checked_in_at && (
                        <span className="text-xs shrink-0 font-semibold" style={{ color: "#16a34a" }}>
                          {new Date(r.checked_in_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                        </span>
                      )}
                    </li>
                  ))
                )}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
