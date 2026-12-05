"use client";

import { useState, use, useEffect, useRef } from "react";
import { supabase } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { QRCodeCanvas } from "qrcode.react";
import { ArrowLeft, Loader2, Download, Printer, Copy, Check, UserPlus, AlertTriangle, FileSpreadsheet } from "lucide-react";
import { csvCell, downloadCSV } from "@/lib/exportCsv";
import { guestTypeLabel } from "@/lib/guestType";

type Signup = { name: string; email: string; phone: string | null; created_at: string; entered_at: string | null; guest_type: string | null; guest_type_other: string | null; hasTicket: boolean };

// The list refreshes itself while the page is open, so a host watching it at
// the venue sees new sign-ups arrive without reloading.
const REFRESH_MS = 15_000;

// www is the canonical host; the bare domain answers with a redirect, which
// is a wasted round trip on a weak mobile signal at the venue.
const SITE_URL = "https://www.flexpasshq.com";

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export default function EventSignupsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: eventId } = use(params);
  const router = useRouter();
  const qrRef = useRef<HTMLCanvasElement>(null);
  // Always the live site: a poster printed from a local or preview build
  // must still send guests to production.
  const joinUrl = `${SITE_URL}/join/${eventId}`;
  const [eventTitle, setEventTitle] = useState("");
  const [signups, setSignups] = useState<Signup[] | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [filter, setFilter] = useState<"all" | "new" | "ticket">("all");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loaded = false;
    const load = async () => {
      if (document.hidden && loaded) return; // don't poll from a background tab
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { router.push("/login"); return; }
      try {
        const res = await fetch(`/api/event-signup?eventId=${encodeURIComponent(eventId)}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const data = await res.json();
        if (cancelled) return;
        // A failed background refresh keeps the list already on screen.
        if (!res.ok) { if (!loaded) setError(data.error || "Couldn't load sign-ups"); return; }
        loaded = true;
        setError("");
        setEventTitle(String(data.event.title || "").trim());
        setSignups(data.signups);
        setUpdatedAt(new Date());
      } catch {
        if (!cancelled && !loaded) setError("Couldn't load sign-ups. Refresh to try again.");
      }
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    const onVisible = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { cancelled = true; clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [eventId, router]);

  const newCount = signups?.filter(s => !s.hasTicket).length ?? 0;
  const ticketCount = (signups?.length ?? 0) - newCount;
  const shown = (signups ?? []).filter(s => filter === "all" || (filter === "new" ? !s.hasTicket : s.hasTicket));

  const fileBase = (eventTitle || "event").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();

  const downloadQr = () => {
    const canvas = qrRef.current;
    if (!canvas) return;
    const a = Object.assign(document.createElement("a"), { href: canvas.toDataURL("image/png"), download: `${fileBase}-signup-qr.png` });
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  };

  // Opens a clean A4 poster in a new window and prints it.
  const printPoster = () => {
    const canvas = qrRef.current;
    if (!canvas) return;
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Join FlexPass</title>
<style>
  @page { size: A4; margin: 18mm; }
  body { font-family: 'Helvetica Neue', Arial, sans-serif; text-align: center; color: #0E0D0D; margin: 0; }
  .brand { font-size: 40px; font-weight: 800; color: #480082; letter-spacing: -1px; margin-top: 10mm; }
  .event { font-size: 18px; color: #555; margin: 4mm 0 10mm; }
  h1 { font-size: 46px; margin: 0 0 4mm; }
  p { font-size: 20px; color: #333; margin: 0 0 10mm; }
  img { width: 120mm; height: 120mm; image-rendering: pixelated; }
  .url { font-size: 15px; color: #666; margin-top: 6mm; word-break: break-all; }
  .bar { height: 6px; background: linear-gradient(90deg,#480082,#9F67FE,#FFB700); margin-top: 10mm; border-radius: 3px; }
</style></head><body>
  <div class="brand">FlexPass</div>
  <div class="event">${escapeHtml(eventTitle)}</div>
  <h1>Scan to join</h1>
  <p>Get early access to the next events, giveaways and more.</p>
  <img src="${canvas.toDataURL("image/png")}" alt="QR code" />
  <div class="url">${escapeHtml(joinUrl)}</div>
  <div class="bar"></div>
  <script>window.onload = () => { window.print(); };</script>
</body></html>`);
    w.document.close();
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked — the link is visible to copy by hand */ }
  };

  const exportCsv = () => {
    if (!signups) return;
    const rows = [["Name", "Here as", "Email", "Phone", "Type", "Signed up", "Let in at door"], ...signups.map(s => [
      csvCell(s.name), csvCell(guestTypeLabel(s.guest_type, s.guest_type_other)), csvCell(s.email), csvCell(s.phone || ""),
      csvCell(s.hasTicket ? "Ticket holder" : "New"),
      csvCell(new Date(s.created_at).toLocaleString("en-NG")),
      csvCell(s.entered_at ? new Date(s.entered_at).toLocaleString("en-NG") : ""),
    ])];
    downloadCSV(rows, `${fileBase}-signups.csv`);
  };

  const card = { backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)" };
  const secondaryBtn = "flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-sm transition hover:opacity-80 disabled:opacity-50";
  const secondaryStyle = { backgroundColor: "var(--surface-raised)", color: "var(--text-primary)", border: "1px solid var(--card-border)" };

  return (
    <div className="max-w-4xl mx-auto">
      <div className="flex items-center gap-3 mb-6">
        <Link href={`/dashboard/events/${eventId}/edit`}
          className="p-2 rounded-xl transition hover:opacity-70"
          style={{ backgroundColor: "var(--surface-raised)", color: "var(--text-secondary)" }}>
          <ArrowLeft size={18} />
        </Link>
        <div>
          <h1 className="text-xl font-bold text-theme">Venue Sign-ups</h1>
          <p className="text-xs text-theme-2 mt-0.5">
            Put this QR code up at {eventTitle || "your event"} so guests can leave their details
          </p>
        </div>
      </div>

      {error ? (
        <div className="flex items-center gap-2 text-sm text-red-500 bg-red-500/10 rounded-xl px-4 py-3">
          <AlertTriangle size={15} /> {error}
        </div>
      ) : (
        <div className="grid md:grid-cols-[320px_1fr] gap-6">
          {/* QR poster */}
          <div className="rounded-2xl p-6 flex flex-col items-center gap-4 h-fit" style={card}>
            <div className="rounded-xl bg-white p-3">
              {joinUrl
                ? <QRCodeCanvas ref={qrRef} value={joinUrl} size={560} level="M" marginSize={2} style={{ width: 240, height: 240 }} />
                : <div className="w-[240px] h-[240px] flex items-center justify-center"><Loader2 className="animate-spin" /></div>}
            </div>
            <p className="text-xs text-theme-2 text-center break-all">{joinUrl}</p>
            <div className="grid grid-cols-2 gap-2 w-full">
              <button onClick={printPoster} disabled={!joinUrl} className={secondaryBtn} style={secondaryStyle}>
                <Printer size={15} /> Print poster
              </button>
              <button onClick={downloadQr} disabled={!joinUrl} className={secondaryBtn} style={secondaryStyle}>
                <Download size={15} /> QR image
              </button>
            </div>
            <button onClick={copyLink} disabled={!joinUrl} className={`${secondaryBtn} w-full`} style={secondaryStyle}>
              {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Link copied" : "Copy sign-up link"}
            </button>
          </div>

          {/* Sign-ups list */}
          <div className="rounded-2xl overflow-hidden" style={card}>
            <div className="px-6 py-4 flex items-center justify-between gap-3"
              style={{ borderBottom: "1px solid var(--card-border)", backgroundColor: "var(--surface-raised)" }}>
              <div className="min-w-0">
                <span className="flex items-center gap-2 text-sm font-semibold text-theme">
                  <UserPlus size={15} style={{ color: "var(--brand-lavender)" }} />
                  {signups ? `${signups.length} sign-up${signups.length === 1 ? "" : "s"}` : "Sign-ups"}
                </span>
                {updatedAt && (
                  <span className="flex items-center gap-1.5 text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                    <span className="h-1.5 w-1.5 rounded-full animate-pulse" style={{ backgroundColor: "#16a34a" }} />
                    Updates automatically · last {updatedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}
                  </span>
                )}
              </div>
              <button onClick={exportCsv} disabled={!signups || signups.length === 0} className={secondaryBtn} style={secondaryStyle}>
                <FileSpreadsheet size={15} /> Export CSV
              </button>
            </div>
            {signups && signups.length > 0 && (
              <div className="px-6 pt-4 flex flex-wrap gap-2">
                {([
                  ["all", `All (${signups.length})`],
                  ["new", `New people (${newCount})`],
                  ["ticket", `Ticket holders (${ticketCount})`],
                ] as const).map(([key, label]) => (
                  <button key={key} onClick={() => setFilter(key)}
                    className="px-3 py-1.5 rounded-full text-xs font-semibold transition"
                    style={filter === key
                      ? { backgroundColor: "var(--brand-indigo)", color: "#fff" }
                      : { backgroundColor: "var(--surface-raised)", color: "var(--text-secondary)", border: "1px solid var(--card-border)" }}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            {!signups ? (
              <div className="p-10 flex justify-center"><Loader2 className="animate-spin" style={{ color: "var(--brand-indigo)" }} /></div>
            ) : signups.length === 0 ? (
              <p className="p-10 text-center text-sm text-theme-2">
                No sign-ups yet. Print the poster or share the link, and new sign-ups will show up here.
              </p>
            ) : shown.length === 0 ? (
              <p className="p-10 text-center text-sm text-theme-2">No one in this group yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wider text-theme-2">
                      <th className="px-6 py-3 font-semibold">Name</th>
                      <th className="px-6 py-3 font-semibold whitespace-nowrap">Here as</th>
                      <th className="px-6 py-3 font-semibold">Email</th>
                      <th className="px-6 py-3 font-semibold">Phone</th>
                      <th className="px-6 py-3 font-semibold whitespace-nowrap">Signed up</th>
                      <th className="px-6 py-3 font-semibold whitespace-nowrap">At the door</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(s => (
                      <tr key={s.email} style={{ borderTop: "1px solid var(--card-border)" }}>
                        <td className="px-6 py-3 text-theme">
                          <span className="block">{s.name}</span>
                          <span className="inline-block mt-1 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md"
                            style={s.hasTicket
                              ? { backgroundColor: "rgba(72,0,130,0.1)", color: "var(--brand-indigo)" }
                              : { backgroundColor: "rgba(255,183,0,0.18)", color: "#b45309" }}>
                            {s.hasTicket ? "Ticket holder" : "New"}
                          </span>
                        </td>
                        <td className="px-6 py-3 text-theme-2">{guestTypeLabel(s.guest_type, s.guest_type_other) || "—"}</td>
                        <td className="px-6 py-3 text-theme-2 break-all">{s.email}</td>
                        <td className="px-6 py-3 text-theme-2 whitespace-nowrap">{s.phone || "—"}</td>
                        <td className="px-6 py-3 text-theme-2 whitespace-nowrap">
                          {new Date(s.created_at).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                        </td>
                        <td className="px-6 py-3 whitespace-nowrap">
                          {s.entered_at ? (
                            <span className="text-xs font-semibold" style={{ color: "#16a34a" }}>
                              Let in via sign-up · {new Date(s.entered_at).toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" })}
                            </span>
                          ) : s.hasTicket ? (
                            <span className="text-xs text-theme-2">Uses their ticket</span>
                          ) : (
                            <span className="text-xs text-theme-2">Not yet</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
