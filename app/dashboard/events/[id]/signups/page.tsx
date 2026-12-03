"use client";

import { useState, use, useEffect, useRef } from "react";
import { supabase } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { QRCodeCanvas } from "qrcode.react";
import { ArrowLeft, Loader2, Download, Printer, Copy, Check, UserPlus, AlertTriangle, FileSpreadsheet } from "lucide-react";
import { csvCell, downloadCSV } from "@/lib/exportCsv";

type Signup = { name: string; email: string; phone: string | null; created_at: string };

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

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { router.push("/login"); return; }
      try {
        const res = await fetch(`/api/event-signup?eventId=${encodeURIComponent(eventId)}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) { setError(data.error || "Couldn't load sign-ups"); return; }
        setEventTitle(String(data.event.title || "").trim());
        setSignups(data.signups);
      } catch {
        if (!cancelled) setError("Couldn't load sign-ups. Refresh to try again.");
      }
    })();
    return () => { cancelled = true; };
  }, [eventId, router]);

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
    const rows = [["Name", "Email", "Phone", "Signed up"], ...signups.map(s => [
      csvCell(s.name), csvCell(s.email), csvCell(s.phone || ""), csvCell(new Date(s.created_at).toLocaleString("en-NG")),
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
              <span className="flex items-center gap-2 text-sm font-semibold text-theme">
                <UserPlus size={15} style={{ color: "var(--brand-lavender)" }} />
                {signups ? `${signups.length} sign-up${signups.length === 1 ? "" : "s"}` : "Sign-ups"}
              </span>
              <button onClick={exportCsv} disabled={!signups || signups.length === 0} className={secondaryBtn} style={secondaryStyle}>
                <FileSpreadsheet size={15} /> Export CSV
              </button>
            </div>
            {!signups ? (
              <div className="p-10 flex justify-center"><Loader2 className="animate-spin" style={{ color: "var(--brand-indigo)" }} /></div>
            ) : signups.length === 0 ? (
              <p className="p-10 text-center text-sm text-theme-2">
                No sign-ups yet. Print the poster or share the link, and new sign-ups will show up here.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wider text-theme-2">
                      <th className="px-6 py-3 font-semibold">Name</th>
                      <th className="px-6 py-3 font-semibold">Email</th>
                      <th className="px-6 py-3 font-semibold">Phone</th>
                      <th className="px-6 py-3 font-semibold whitespace-nowrap">Signed up</th>
                    </tr>
                  </thead>
                  <tbody>
                    {signups.map(s => (
                      <tr key={s.email} style={{ borderTop: "1px solid var(--card-border)" }}>
                        <td className="px-6 py-3 text-theme">{s.name}</td>
                        <td className="px-6 py-3 text-theme-2 break-all">{s.email}</td>
                        <td className="px-6 py-3 text-theme-2 whitespace-nowrap">{s.phone || "—"}</td>
                        <td className="px-6 py-3 text-theme-2 whitespace-nowrap">
                          {new Date(s.created_at).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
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
