"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2, CheckCircle2, AlertCircle, Sparkles } from "lucide-react";
import { sanitizeEmail } from "@/lib/sanitizeEmail";
import { GUEST_TYPE_OTHER_MAX, type GuestType } from "@/lib/guestType";

const GUEST_TYPE_OPTIONS: { value: GuestType; label: string }[] = [
  { value: "student", label: "Student" },
  { value: "volunteer", label: "Volunteer" },
  { value: "other", label: "Other" },
];

export default function JoinForm({ eventId, eventTitle, organizer }: { eventId: string; eventTitle: string; organizer: string }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [adult, setAdult] = useState(false);
  const [guestType, setGuestType] = useState<GuestType | "">("");
  const [guestTypeOther, setGuestTypeOther] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [message, setMessage] = useState("");
  const [again, setAgain] = useState(false);

  // For a shared phone at the sign-up desk: clear everything for the next guest.
  const nextPerson = () => {
    setName(""); setEmail(""); setPhone(""); setAdult(false);
    setGuestType(""); setGuestTypeOther("");
    setMessage(""); setAgain(false); setStatus("idle");
    window.scrollTo({ top: 0 });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guestType) { setStatus("error"); setMessage("Please choose Student, Volunteer or Other."); return; }
    setStatus("loading");
    setMessage("");
    try {
      const res = await fetch("/api/event-signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId, name, email, phone, adult, guestType, guestTypeOther: guestType === "other" ? guestTypeOther : "" }),
      });
      const data = await res.json();
      if (!res.ok) { setStatus("error"); setMessage(data.error || "Something went wrong."); return; }
      setAgain(!!data.alreadySignedUp);
      setStatus("done");
    } catch {
      setStatus("error");
      setMessage("Couldn't connect. Check your internet and try again.");
    }
  };

  const inputStyle = { backgroundColor: "var(--input-bg)", border: "1px solid var(--input-border)", color: "var(--text-primary)" };
  const inputClass = "w-full px-4 py-3 rounded-xl focus:outline-none focus:ring-2 transition text-base";

  if (status === "done") {
    return (
      <div className="rounded-3xl shadow-xl overflow-hidden" style={{ backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)" }}>
        <div className="h-1.5 w-full grad-brand" />
        <div className="p-10 flex flex-col items-center gap-5 text-center">
          <div className="h-20 w-20 rounded-full flex items-center justify-center"
            style={{ backgroundColor: "rgba(72,0,130,0.12)", border: "2px solid var(--brand-indigo)" }}>
            <CheckCircle2 className="h-10 w-10" style={{ color: "var(--brand-indigo)" }} />
          </div>
          <div>
            <h2 className="font-display text-2xl font-bold mb-2" style={{ color: "var(--text-primary)" }}>
              {again ? "You're already in!" : "You're in!"}
            </h2>
            <p className="text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
              {again
                ? "We've updated your details. Enjoy the event!"
                : "Thanks for joining. Check your inbox for a welcome email, and enjoy the event!"}
            </p>
          </div>
          <div className="mt-2 flex flex-col gap-2.5 w-full max-w-xs">
            <Link href="/events"
              className="text-sm font-semibold px-6 py-3 rounded-xl transition hover:opacity-80 text-white"
              style={{ backgroundColor: "var(--brand-indigo)" }}>
              See upcoming events
            </Link>
            <button onClick={nextPerson}
              className="text-sm font-semibold px-6 py-3 rounded-xl transition hover:opacity-80"
              style={{ backgroundColor: "var(--surface-raised)", color: "var(--text-primary)", border: "1px solid var(--card-border)" }}>
              Sign up next person
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-3xl shadow-xl overflow-hidden" style={{ backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)" }}>
      <div className="h-1.5 w-full grad-brand" />
      <form onSubmit={submit} className="p-8">
        <div className="h-12 w-12 rounded-2xl flex items-center justify-center mb-6" style={{ backgroundColor: "rgba(72,0,130,0.1)" }}>
          <Sparkles className="h-6 w-6" style={{ color: "var(--brand-indigo)" }} />
        </div>
        <p className="text-xs font-semibold uppercase tracking-wider mb-1" style={{ color: "var(--brand-indigo)" }}>{eventTitle}</p>
        <h1 className="font-display text-2xl font-bold mb-1" style={{ color: "var(--text-primary)" }}>Join FlexPass</h1>
        <p className="text-sm mb-7" style={{ color: "var(--text-muted)" }}>
          Be the first to hear about the next events — early tickets, giveaways and more.
        </p>

        <div className="space-y-4">
          <div>
            <label htmlFor="join-name" className="text-sm font-medium block mb-1.5" style={{ color: "var(--text-secondary)" }}>Full name</label>
            <input id="join-name" type="text" required maxLength={100} autoComplete="name"
              value={name} onChange={e => setName(e.target.value)} placeholder="Ada Okafor"
              className={inputClass} style={inputStyle} />
          </div>
          <div>
            <label htmlFor="join-email" className="text-sm font-medium block mb-1.5" style={{ color: "var(--text-secondary)" }}>Email</label>
            <input id="join-email" type="email" required autoComplete="email" inputMode="email"
              value={email} onChange={e => setEmail(sanitizeEmail(e.target.value))} placeholder="you@example.com"
              className={inputClass} style={inputStyle} />
          </div>
          <div>
            <label htmlFor="join-phone" className="text-sm font-medium block mb-1.5" style={{ color: "var(--text-secondary)" }}>
              Phone <span className="font-normal" style={{ color: "var(--text-muted)" }}>(optional)</span>
            </label>
            <input id="join-phone" type="tel" autoComplete="tel" inputMode="tel"
              value={phone} onChange={e => setPhone(e.target.value)} placeholder="0803 123 4567"
              className={inputClass} style={inputStyle} />
          </div>

          <fieldset>
            <legend className="text-sm font-medium block mb-1.5" style={{ color: "var(--text-secondary)" }}>I&apos;m here as a…</legend>
            <div className="grid grid-cols-3 gap-2" role="radiogroup">
              {GUEST_TYPE_OPTIONS.map(o => {
                const on = guestType === o.value;
                return (
                  <button key={o.value} type="button" role="radio" aria-checked={on}
                    onClick={() => setGuestType(o.value)}
                    className="py-3 rounded-xl text-sm font-semibold transition"
                    style={on
                      ? { backgroundColor: "var(--brand-indigo)", color: "#fff", border: "1px solid var(--brand-indigo)" }
                      : { ...inputStyle }}>
                    {o.label}
                  </button>
                );
              })}
            </div>
            {guestType === "other" && (
              <input type="text" required autoFocus maxLength={GUEST_TYPE_OTHER_MAX} aria-label="What are you here as?"
                value={guestTypeOther} onChange={e => setGuestTypeOther(e.target.value)}
                placeholder="What are you? e.g. Parent, Teacher, Vendor"
                className={`${inputClass} mt-2`} style={inputStyle} />
            )}
          </fieldset>

          <label className="flex items-start gap-3 cursor-pointer select-none">
            <input type="checkbox" required checked={adult} onChange={e => setAdult(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--brand-indigo)]" />
            <span className="text-sm" style={{ color: "var(--text-secondary)" }}>
              I&apos;m 18 or older
              <span className="block text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
                Under 18? Ask your teacher or a parent to sign up instead.
              </span>
            </span>
          </label>

          {status === "error" && (
            <p className="flex items-center gap-2 text-red-500 text-sm bg-red-500/10 px-4 py-2.5 rounded-xl">
              <AlertCircle size={15} className="shrink-0" /> {message}
            </p>
          )}

          <button type="submit" disabled={status === "loading"}
            className="w-full py-3.5 rounded-xl font-semibold transition flex items-center justify-center gap-2 disabled:opacity-60 text-white"
            style={{ backgroundColor: "var(--brand-indigo)" }}>
            {status === "loading" ? <Loader2 className="h-5 w-5 animate-spin" /> : "Join"}
          </button>

          <p className="text-xs leading-relaxed text-center" style={{ color: "var(--text-muted)" }}>
            Your details are shared with FlexPass and {organizer}, who may contact you about future events.
            You can unsubscribe from FlexPass emails at any time.
          </p>
        </div>
      </form>
    </div>
  );
}
