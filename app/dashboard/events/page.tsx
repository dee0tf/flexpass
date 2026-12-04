"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { Loader2, Calendar, MapPin, ExternalLink, Copy, Check, Edit, EyeOff, UserCheck } from "lucide-react";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { Toast, ToastState, ToastType } from "@/components/Toast";

export default function MyEventsPage() {
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [duplicating, setDuplicating] = useState<string | null>(null);
  const [duplicated, setDuplicated] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const [attendance, setAttendance] = useState<Record<string, { in: number; total: number }>>({});
  // Venue sign-ups let in at the door (not ticket holders), per event.
  const [signupsIn, setSignupsIn] = useState<Record<string, number>>({});
  const showToast = useCallback((message: string, type: ToastType = "error") => {
    setToast({ message, type });
  }, []);
  const router = useRouter();

  useEffect(() => {
    loadEvents();
  }, []);

  async function loadEvents() {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return;

    const { data } = await supabase
      .from("events")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    setEvents(data || []);
    setLoading(false);

    if (data?.length) {
      const { data: tickets } = await fetchAllRows<{ event_id: string; status: string }>((from, to) => supabase
        .from("tickets").select("event_id, status")
        .in("event_id", data.map(e => e.id)).in("status", ["valid", "scanned"])
        .order("id")
        .range(from, to));
      const counts: Record<string, { in: number; total: number }> = {};
      for (const t of tickets) {
        const c = (counts[t.event_id] ??= { in: 0, total: 0 });
        c.total += 1;
        if (t.status === "scanned") c.in += 1;
      }
      setAttendance(counts);

      try {
        const res = await fetch("/api/dashboard/signup-attendance", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session!.access_token}` },
          body: JSON.stringify({ eventIds: data.map(e => e.id) }),
        });
        if (res.ok) setSignupsIn((await res.json()).counts || {});
      } catch { /* the cards still show ticket check-ins */ }
    }
  }

  async function handleDuplicate(eventId: string) {
    setDuplicating(eventId);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const res = await fetch("/api/duplicate-event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ eventId }),
      });

      const data = await res.json();
      if (res.ok && data.newEventId) {
        setDuplicated(eventId);
        setTimeout(() => setDuplicated(null), 2000);
        await loadEvents();
        router.push(`/dashboard/events/${data.newEventId}/edit`);
      } else {
        showToast(data.error || "Failed to duplicate event", "error");
      }
    } catch {
      showToast("Something went wrong. Please try again.", "error");
    } finally {
      setDuplicating(null);
    }
  }

  if (loading) return <div className="p-10"><Loader2 className="animate-spin text-[#480082]" /></div>;

  return (
    <div>
      <Toast toast={toast} onClose={() => setToast(null)} />
      <div className="flex justify-between items-center mb-6 gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-theme">My Events</h1>
          <p className="text-theme-2 text-sm mt-1">{events.length} event{events.length !== 1 ? "s" : ""} created</p>
        </div>
        <Link href="/create" className="shrink-0">
          <button className="bg-[#480082] text-white px-3 sm:px-4 py-2 rounded-lg text-sm font-bold hover:bg-[#3a006b] transition">
            + <span className="hidden sm:inline">New </span>Event
          </button>
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {events.map((event) => (
          <div key={event.id} className="rounded-xl overflow-hidden shadow-sm hover:shadow-md transition" style={{ backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)" }}>
            <div className="h-32 bg-slate-100 relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {event.image_url && <img src={event.image_url} alt={event.title} className="w-full h-full object-cover" />}
              <div className="absolute top-2 right-2 bg-white/90 backdrop-blur px-2 py-1 rounded-md text-xs font-bold text-[#480082]">
                ₦{(event.price ?? 0).toLocaleString()}
              </div>
              {event.is_unlisted && (
                <div className="absolute top-2 left-2 flex items-center gap-1 bg-white/90 backdrop-blur px-2 py-1 rounded-md text-xs font-bold text-[#480082]">
                  <EyeOff size={11} /> Private
                </div>
              )}
            </div>
            <div className="p-4">
              <h3 className="font-bold text-theme truncate">{event.title}</h3>
              <div className="flex items-center gap-2 text-theme-2 text-sm mt-2">
                <Calendar size={14} />
                <span>{new Date(event.date).toLocaleDateString()}</span>
              </div>
              <div className="flex items-center gap-2 text-theme-2 text-sm mt-1">
                <MapPin size={14} />
                <span className="truncate">{event.location}</span>
              </div>
              {(attendance[event.id] || signupsIn[event.id]) && (() => {
                const a = attendance[event.id] ?? { in: 0, total: 0 };
                const fromSignups = signupsIn[event.id] ?? 0;
                return (
                  <div className="flex items-start gap-2 text-sm mt-1">
                    <UserCheck size={14} className="mt-0.5 shrink-0" style={{ color: "#16a34a" }} />
                    <span className="text-theme-2">
                      <strong style={{ color: "#16a34a" }}>{a.in + fromSignups}</strong> checked in
                      {" · "}
                      <strong style={{ color: "#d97706" }}>{a.total - a.in}</strong> not yet
                      {fromSignups > 0 && (
                        <span className="block text-xs" style={{ color: "var(--text-muted)" }}>
                          incl. {fromSignups} venue sign-up{fromSignups === 1 ? "" : "s"} (no ticket)
                        </span>
                      )}
                    </span>
                  </div>
                );
              })()}

              <div className="mt-4 pt-4 border-t border-slate-100 flex gap-2">
                <Link
                  href={`/events/${event.id}`}
                  className="flex-1 text-center text-xs font-bold text-[#480082] bg-[#480082]/5 py-2 rounded-lg hover:bg-[#480082]/10 transition flex items-center justify-center gap-1"
                >
                  <ExternalLink size={12} /> View
                </Link>
                <Link
                  href={`/dashboard/events/${event.id}/edit`}
                  className="flex-1 text-center text-xs font-bold text-slate-600 bg-slate-100 py-2 rounded-lg hover:bg-slate-200 transition flex items-center justify-center gap-1"
                >
                  <Edit size={12} /> Edit
                </Link>
                <button
                  onClick={() => handleDuplicate(event.id)}
                  disabled={duplicating === event.id}
                  className="flex-1 text-xs font-bold text-slate-600 bg-slate-100 py-2 rounded-lg hover:bg-slate-200 transition flex items-center justify-center gap-1 disabled:opacity-60"
                >
                  {duplicating === event.id ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : duplicated === event.id ? (
                    <><Check size={12} className="text-green-500" /> Done</>
                  ) : (
                    <><Copy size={12} /> Copy</>
                  )}
                </button>
              </div>
            </div>
          </div>
        ))}

        {events.length === 0 && (
          <div className="col-span-full text-center py-12 text-slate-400">
            You haven&apos;t created any events yet.
          </div>
        )}
      </div>
    </div>
  );
}
