"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import {
  Rocket, Calendar, BarChart2, Users, ScanLine, Wallet,
  CheckCircle2, Lightbulb, Play, ChevronRight, ArrowRight, BookOpen, Tag, Mail, QrCode,
} from "lucide-react";

// ── Swap these YouTube video IDs once you've recorded your walkthroughs ──
const VIDEO_IDS: Record<string, string> = {
  "getting-started": "1sHi300ZQHs",
  "creating-event":  "REPLACE_VIDEO_ID",
  "ticket-tiers":    "REPLACE_VIDEO_ID",
  "discounts":       "REPLACE_VIDEO_ID",
  "promoters":       "REPLACE_VIDEO_ID",
  "managing":        "REPLACE_VIDEO_ID",
  "signups":         "REPLACE_VIDEO_ID",
  "checkin":         "REPLACE_VIDEO_ID",
  "wallet":          "REPLACE_VIDEO_ID",
  "analytics":       "REPLACE_VIDEO_ID",
};

type Step = { title: string; body: string };
type Section = {
  id: string;
  icon: React.ElementType;
  label: string;
  accent: string;
  badge: string;
  description: string;
  steps: Step[];
  tips: string[];
};

const sections: Section[] = [
  {
    id: "getting-started",
    icon: Rocket,
    label: "Getting Started",
    accent: "#9F67FE",
    badge: "Start here",
    description:
      "Set up your account once, and every event you create will look professional and send you the right alerts.",
    steps: [
      {
        title: "Create your account",
        body: "Sign up on flexpasshq.com with an email you check often. Sale alerts and payout updates go to this address.",
      },
      {
        title: "Complete your profile",
        body: "Go to Dashboard → Settings. Add your full name and an Organizer display name (e.g. \"Lagos Vibes Collective\"). The display name is what guests see on your events and tickets.",
      },
      {
        title: "Add your brand logo",
        body: "In Settings, upload your logo and tick \"Show my logo in FlexPass's Trusted by section\" to appear on the FlexPass homepage.",
      },
      {
        title: "Turn on sale alerts",
        body: "In Settings, turn on Browser Notifications for a pop-up the moment someone buys a ticket (while your dashboard is open), and choose your email notifications for new sales and payout updates.",
      },
      {
        title: "Add your bank details",
        body: "Go to Dashboard → Wallet and save your bank account before your first event goes on sale, so you can withdraw as soon as tickets sell.",
      },
    ],
    tips: [
      "The Verified Host badge shows on your events and builds trust with buyers. FlexPass gives it to hosts it has checked, so contact us to be considered.",
      "Lost a phone or shared your login? Settings → Sign out of all devices ends every session.",
    ],
  },
  {
    id: "creating-event",
    icon: Calendar,
    label: "Creating an Event",
    accent: "#FFB700",
    badge: "Core skill",
    description:
      "One form covers your event and its tickets. Publish it, and it's live straight away.",
    steps: [
      {
        title: "Click 'Host an Event'",
        body: "From the homepage, or New Event on your dashboard.",
      },
      {
        title: "Fill in your event details",
        body: "Title, organizer name, date and start time, category, and a description that sells the experience: who's performing, the vibe, the dress code, what's included.",
      },
      {
        title: "Choose how to show the venue",
        body: "Public shows the address to everyone. Pay to Reveal hides it until someone has a ticket. TBA lets you open sales before the venue is confirmed.",
      },
      {
        title: "Upload a cover image",
        body: "A wide 16:9 banner (at least 1200×675) looks best on event cards. A strong image is the biggest reason people click.",
      },
      {
        title: "Add ticket types and publish",
        body: "Add at least one ticket type (see Ticket Types), then click Publish. Public events appear in Browse Events and search at once.",
      },
      {
        title: "Share the link",
        body: "Copy the link from the success screen, or Edit → Copy shareable link. Post it on WhatsApp, Instagram, TikTok and X.",
      },
    ],
    tips: [
      "Venue was TBA? Go to Edit → Location, switch to Public or Pay to Reveal and type the address. Pages and tickets update at once, but nobody is notified, so use Email attendees and social media.",
      "Tick 'Make this a private / secret event' for invite-only events: they're hidden from the homepage, Browse Events and search, and only people with the link can buy.",
      "Running a series? My Events → Duplicate copies an event with its ticket types.",
      "Use 'Stop selling tickets on' to close all sales at a set time.",
    ],
  },
  {
    id: "ticket-tiers",
    icon: BarChart2,
    label: "Ticket Types",
    accent: "#48B2FF",
    badge: "Maximise revenue",
    description:
      "Add as many ticket types as you like. Quick-add buttons create Early Bird, Regular, VIP, Table of 5 and Sponsored.",
    steps: [
      {
        title: "Regular",
        body: "One ticket, one person, one QR code. Use it for Early Bird, Regular, VIP or free entry (set the price to ₦0).",
      },
      {
        title: "Table / Bundle",
        body: "The buyer pays once for a set number of people (e.g. a table of 5) and gets a separate QR code for each person. Set the price per table, people per table, and how many tables.",
      },
      {
        title: "Group",
        body: "The buyer picks their own headcount, priced per ticket. You can set a minimum number of tickets and a bulk discount, e.g. 10% off each ticket at 10 or more. Great for schools, churches and companies.",
      },
      {
        title: "Sponsored",
        body: "Hidden from the public. You give these out yourself from the event's edit page, for giveaways, partners, press or artists' guests. The ticket keeps its value; the guest just doesn't pay.",
      },
      {
        title: "Fine-tune each type",
        body: "Every type has a name, price, quantity, an optional end date (perfect for Early Bird), and an optional description shown to buyers, so spell out VIP perks.",
      },
      {
        title: "Know who pays the fee",
        body: "FlexPass adds a 5% service fee on top for the buyer: a ₦10,000 ticket costs the buyer ₦10,500, and your earnings count from the ₦10,000. Free tickets have no fee. Want a round checkout price? Use 'Set what buyers pay at checkout (fee included)'.",
      },
    ],
    tips: [
      "Layer your prices: a small, cheap Early Bird → Regular → VIP. Early Bird sell-outs create buzz.",
      "Cap quantities even if the venue is big. Limited numbers push people to buy sooner.",
      "A ticket type that has sold tickets can't be removed. To stop selling it, lower its quantity to the number already sold.",
    ],
  },
  {
    id: "discounts",
    icon: Tag,
    label: "Discount Codes",
    accent: "#FF8A3D",
    badge: "Promos",
    description:
      "Run promotions like Black Friday, student deals or influencer codes. Buyers type the code at checkout.",
    steps: [
      {
        title: "Open My Events → Edit → Discount Codes",
        body: "Click New code. Codes are 3 to 20 characters: letters, numbers, - or _ (e.g. BLACKFRIDAY).",
      },
      {
        title: "Set the discount",
        body: "Choose how much comes off the ticket price. The 5% fee is worked out on the discounted price.",
      },
      {
        title: "Limit it (optional)",
        body: "Set start and end times (e.g. Friday 00:00 to Monday 23:59), a maximum number of tickets (a table counts as one), ticket types to exclude, and 'One use per person' (one order per email).",
      },
      {
        title: "Decide on stacking",
        body: "'Add on top of group bulk discounts': off gives buyers whichever discount is bigger; on takes the code off the already-discounted group price.",
      },
    ],
    tips: [
      "Give each influencer their own code (e.g. TOLU10). Together with promoter links, you'll see exactly who drives sales.",
      "Codes don't work on Sponsored tickets.",
    ],
  },
  {
    id: "promoters",
    icon: Users,
    label: "Promoters",
    accent: "#FF6B6B",
    badge: "Grow your sales",
    description:
      "Give your street team and influencers their own tracked links, and see exactly how many tickets each one drives.",
    steps: [
      {
        title: "Go to Dashboard → Promoters",
        body: "Choose the event you want to promote.",
      },
      {
        title: "Add a promoter",
        body: "Click Add Promoter and type their name (e.g. \"Kemi\" or \"Tunde Lagos\").",
      },
      {
        title: "Send them their link",
        body: "Each promoter gets a unique link like flexpasshq.com/events/…?ref=kemi42. Copy it and send it to them yourself.",
      },
      {
        title: "Watch the numbers",
        body: "Every ticket bought through a link is credited to that promoter. You see tickets and revenue per promoter, plus totals for all promoters. Analytics also shows where your buyers come from.",
      },
      {
        title: "Pay commission",
        body: "Commission is between you and your promoter. Agree the rate before the event (e.g. ₦500 per ticket) and pay them yourself based on these numbers.",
      },
    ],
    tips: [
      "Brief promoters on the vibe, dress code and ticket types. An informed promoter sells more.",
      "Check this page daily in the last 72 hours before the event, when the final push matters most.",
    ],
  },
  {
    id: "managing",
    icon: Mail,
    label: "Managing Your Event",
    accent: "#00B8D9",
    badge: "After launch",
    description:
      "Everything about one event lives on its edit page: My Events → Edit.",
    steps: [
      {
        title: "Edit anything",
        body: "Change the title, description, image, date, time, venue, category, private setting and ticket types. Changes go live on the event page as soon as you save.",
      },
      {
        title: "Email attendees",
        body: "Edit → Email attendees (or from Overview). Send to all ticket types or only some (e.g. only VIP). Send a test to yourself first, then send it to everyone.",
      },
      {
        title: "Download your attendee list",
        body: "Each ticket type has Download CSV, and Overview has Export CSV. Keep a copy before event day in case the venue's internet is poor.",
      },
      {
        title: "Give out Sponsored tickets",
        body: "Add a Sponsored ticket type and save. Then open Issue Sponsored Ticket, enter the guest's name and email, and issue up to 10 at a time. They get their ticket by email like a buyer.",
      },
      {
        title: "Delete an event",
        body: "Events can't be deleted directly because buyers may hold tickets. Click Request to Delete, give a reason, and FlexPass reviews it within 24–48 hours.",
      },
    ],
    tips: [
      "If an organizer cancels an event, ticket holders are entitled to a full refund of the ticket price. Talk to FlexPass before cancelling.",
    ],
  },
  {
    id: "signups",
    icon: QrCode,
    label: "Venue Sign-ups",
    accent: "#E05BD0",
    badge: "Grow your list",
    description:
      "Collect the details of everyone at your venue, including people without a ticket, with a QR poster.",
    steps: [
      {
        title: "Open My Events → Edit → Sign-ups",
        body: "Print poster for an A4 poster with your QR code, Download the QR image, or Copy sign-up link to share it.",
      },
      {
        title: "Guests scan and sign up",
        body: "They enter their name, email, optional phone, choose Student, Volunteer or Other (and say what they are), and confirm they're 18 or older. They join the FlexPass mailing list and get a welcome email.",
      },
      {
        title: "Use desk mode",
        body: "No phone? Open the sign-up link on a staff phone or tablet, fill it in for each guest, and tap 'Sign up next person' to clear the form.",
      },
      {
        title: "Watch your list",
        body: "The list refreshes itself. Each person is tagged New (no ticket) or Ticket holder, with what they're here as. Export CSV for your marketing list.",
      },
      {
        title: "Let them in at the door",
        body: "On Check-In, switch to Venue sign-ups. Show the sign-up QR full-screen, search a name and tap Let in twice. They count toward your attendance, labelled as venue sign-ups.",
      },
    ],
    tips: [
      "'New' sign-ups came without buying through FlexPass. They're your next event's audience, so email them when it goes on sale.",
      "Signing up twice updates someone's details; there are no duplicates.",
    ],
  },
  {
    id: "checkin",
    icon: ScanLine,
    label: "Check-In on Event Day",
    accent: "#00D084",
    badge: "Door management",
    description:
      "Scan tickets at the door with any phone. Each QR code works once, so screenshots and copies are caught.",
    steps: [
      {
        title: "Open Dashboard → Check-In",
        body: "Pick the event and allow camera access. The back camera reads codes fastest.",
      },
      {
        title: "Give door staff their own access",
        body: "Edit → Door Staff Access: create an access code and Copy scanner link. Staff open the link, enter the code once, and can scan without your login. Regenerate the code to cut off old links.",
      },
      {
        title: "Scan and read the result",
        body: "Valid (green): admit. Already Admitted: do not admit, it may be a screenshot. Wrong Event or Invalid: ask for the original ticket email. You're Offline: don't admit anyone until you reconnect.",
      },
      {
        title: "QR won't scan?",
        body: "Use Enter ID and type the reference code printed under the QR, or paste the ticket link.",
      },
      {
        title: "Use the guest list",
        body: "Below the scanner, 'In the venue' shows everyone inside. Under Ticket holders, search a name and tap Admit twice for a guest without their phone. Under Venue sign-ups, let in people from your sign-up list.",
      },
    ],
    tips: [
      "Open check-in 30 minutes before doors and test-scan a few tickets.",
      "Charge every scanning phone, bring a power bank, and check data at the venue.",
      "Never admit on 'Already Admitted': one duplicate admission leads to many.",
    ],
  },
  {
    id: "wallet",
    icon: Wallet,
    label: "Wallet & Getting Paid",
    accent: "#48B2FF",
    badge: "Payouts",
    description:
      "See what you've earned and withdraw it to your bank.",
    steps: [
      {
        title: "Go to Dashboard → Wallet",
        body: "Your available balance, bank settings, and withdrawal history are all here.",
      },
      {
        title: "Add your bank account",
        body: "Select your bank and enter your account number. Your account name fills in automatically once your bank confirms it, so check it's correct, then save.",
      },
      {
        title: "Understand your balance",
        body: "Available balance is your earnings from tickets sold (your ticket price, not the buyer's 5% fee) minus withdrawals you've already requested.",
      },
      {
        title: "Request a withdrawal",
        body: "Click Withdraw Funds and enter an amount (minimum ₦1,000). It shows as Pending Review, and FlexPass pays it to your bank, usually the next business day.",
      },
      {
        title: "Track your payouts",
        body: "Every request and its status is listed in Withdrawal History.",
      },
    ],
    tips: [
      "Add your bank account before your first event goes on sale.",
      "If a payout is late, double-check your bank details, then email flexpasshome@gmail.com with your event name and the amount.",
    ],
  },
  {
    id: "analytics",
    icon: BarChart2,
    label: "Dashboard & Analytics",
    accent: "#9F67FE",
    badge: "Insights",
    description:
      "Know how your events are selling, what's working, and where buyers drop off.",
    steps: [
      {
        title: "Overview",
        body: "Total revenue, tickets sold, your events with quick actions (Email attendees, Export CSV, Edit), recent transactions and checkout completion.",
      },
      {
        title: "Needs your attention",
        body: "Alerts when an event is selling slowly, when many buyers leave checkout before paying, when an event sells out, or when money is ready to withdraw.",
      },
      {
        title: "Analytics page",
        body: "Gross revenue, checkout conversion, average order value, sales pace and momentum, the checkout funnel, where buyers come from, ticket type performance, gender split, new vs returning buyers, and show-up rate.",
      },
      {
        title: "Attendance on My Events",
        body: "Each event card shows checked in and not yet, including people let in from venue sign-ups.",
      },
    ],
    tips: [
      "Sales spikes line up with your posts. Check which day and channel caused them, and repeat it.",
      "If sales stall, a 'last 50 tickets' post or a short discount code usually restarts them.",
      "After the event, check your show-up rate. Below 70% is worth looking into.",
    ],
  },
];

function VideoEmbed({ videoId, title }: { videoId: string; title: string }) {
  const [playing, setPlaying] = useState(false);
  const isPlaceholder = videoId === "REPLACE_VIDEO_ID";

  if (isPlaceholder) {
    return (
      <div
        className="w-full rounded-2xl flex flex-col items-center justify-center gap-3 py-14"
        style={{
          background: "linear-gradient(135deg, rgba(72,0,130,0.08), rgba(159,103,254,0.06))",
          border: "2px dashed rgba(159,103,254,0.25)",
        }}
      >
        <div className="w-14 h-14 rounded-2xl flex items-center justify-center"
          style={{ backgroundColor: "rgba(159,103,254,0.12)" }}>
          <Play size={24} style={{ color: "#9F67FE" }} />
        </div>
        <p className="font-semibold text-sm" style={{ color: "var(--text-primary)" }}>Video coming soon</p>
        <p className="text-xs text-center max-w-xs" style={{ color: "var(--text-muted)" }}>
          Replace the VIDEO_ID in <code className="px-1.5 py-0.5 rounded" style={{ backgroundColor: "var(--surface-raised)" }}>app/dashboard/guide/page.tsx</code> to embed your walkthrough.
        </p>
      </div>
    );
  }

  if (playing) {
    return (
      <div className="relative w-full rounded-2xl overflow-hidden" style={{ paddingBottom: "56.25%" }}>
        <iframe
          className="absolute inset-0 w-full h-full"
          src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0`}
          title={title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
        />
      </div>
    );
  }

  return (
    <button
      onClick={() => setPlaying(true)}
      className="relative w-full rounded-2xl overflow-hidden group"
      style={{ paddingBottom: "56.25%", display: "block" }}
      aria-label={`Play: ${title}`}
    >
      <img
        src={`https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`}
        alt={title}
        className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
        onError={e => {
          (e.target as HTMLImageElement).src = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
        }}
      />
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-4"
        style={{ background: "linear-gradient(135deg, rgba(72,0,130,0.72), rgba(10,8,18,0.6))" }}>
        <div
          className="w-16 h-16 rounded-full flex items-center justify-center transition-transform duration-200 group-hover:scale-110"
          style={{ backgroundColor: "#FFB700", boxShadow: "0 0 36px rgba(255,183,0,0.4)" }}
        >
          <Play size={26} className="text-[#0E0D0D] ml-1" />
        </div>
        <p className="text-white font-semibold text-sm px-6 text-center">{title}</p>
      </div>
    </button>
  );
}

function StepCard({ step, index, accent }: { step: Step; index: number; accent: string }) {
  return (
    <div className="flex gap-4 p-4 rounded-xl transition-colors"
      style={{ backgroundColor: "var(--surface-raised)" }}>
      <div
        className="flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white mt-0.5"
        style={{ backgroundColor: accent }}
      >
        {index + 1}
      </div>
      <div>
        <p className="font-semibold text-sm mb-1" style={{ color: "var(--text-primary)" }}>{step.title}</p>
        <p className="text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>{step.body}</p>
      </div>
    </div>
  );
}

function TipBox({ tips }: { tips: string[] }) {
  return (
    <div className="rounded-2xl p-5 space-y-3"
      style={{ backgroundColor: "rgba(72,0,130,0.05)", border: "1px solid rgba(72,0,130,0.15)" }}>
      <div className="flex items-center gap-2">
        <Lightbulb size={15} style={{ color: "var(--brand-indigo)" }} />
        <span className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--brand-indigo)" }}>
          Pro Tips
        </span>
      </div>
      <ul className="space-y-2.5">
        {tips.map((tip, i) => (
          <li key={i} className="flex gap-2.5 text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            <CheckCircle2 size={14} className="shrink-0 mt-0.5" style={{ color: "var(--brand-indigo)" }} />
            {tip}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function CreatorGuidePage() {
  const [activeId, setActiveId] = useState(sections[0].id);
  const contentRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const active = sections.find(s => s.id === activeId)!;

  const switchSection = (id: string) => {
    setActiveId(id);
    setTimeout(() => {
      contentRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);
  };

  useEffect(() => {
    const el = tabsRef.current?.querySelector(`[data-tab="${activeId}"]`) as HTMLElement | null;
    el?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
  }, [activeId]);

  return (
    <div className="space-y-6">

      {/* ── Page header ── */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <BookOpen size={18} style={{ color: "var(--brand-indigo)" }} />
            <h1 className="text-2xl font-bold" style={{ color: "var(--text-primary)" }}>Creator Guide</h1>
          </div>
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>
            Step-by-step walkthroughs for every part of the FlexPass platform.
          </p>
        </div>
        <Link href="/create"
          className="hidden sm:flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-sm text-white hover:opacity-90 transition shrink-0"
          style={{ backgroundColor: "var(--brand-indigo)" }}>
          Create Event <ArrowRight size={14} />
        </Link>
      </div>

      {/* ── Mobile section tabs ── */}
      <div
        ref={tabsRef}
        className="md:hidden flex gap-2 overflow-x-auto pb-1 no-scrollbar"
      >
        {sections.map(s => {
          const Icon = s.icon;
          const isActive = s.id === activeId;
          return (
            <button
              key={s.id}
              data-tab={s.id}
              onClick={() => switchSection(s.id)}
              className="flex-shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all"
              style={isActive
                ? { backgroundColor: s.accent, color: "#fff" }
                : { backgroundColor: "var(--surface-raised)", color: "var(--text-secondary)", border: "1px solid var(--card-border)" }}
            >
              <Icon size={13} />
              {s.label}
            </button>
          );
        })}
      </div>

      {/* ── Layout: sidebar + content ── */}
      <div className="flex gap-6 items-start">

        {/* Desktop sidebar */}
        <aside className="hidden md:flex flex-col w-52 flex-shrink-0 sticky top-6">
          <div className="rounded-2xl overflow-hidden"
            style={{ backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)" }}>
            <div className="px-4 py-3" style={{ borderBottom: "1px solid var(--card-border)" }}>
              <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>
                Sections
              </p>
            </div>
            <nav className="p-2 space-y-0.5">
              {sections.map(s => {
                const Icon = s.icon;
                const isActive = s.id === activeId;
                return (
                  <button
                    key={s.id}
                    onClick={() => switchSection(s.id)}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-left transition-all"
                    style={isActive
                      ? { backgroundColor: `${s.accent}18`, color: s.accent }
                      : { color: "var(--text-secondary)" }}
                  >
                    <Icon size={15} style={isActive ? { color: s.accent } : {}} />
                    <span className="leading-tight">{s.label}</span>
                    {isActive && <ChevronRight size={13} className="ml-auto shrink-0" style={{ color: s.accent }} />}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Support card */}
          <div className="mt-4 p-4 rounded-2xl text-center"
            style={{ backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)" }}>
            <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-primary)" }}>Need help?</p>
            <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>
              Our team is always on standby.
            </p>
            <a
              href="mailto:flexpasshome@gmail.com"
              className="block w-full text-xs font-bold py-2 rounded-xl text-white hover:opacity-90 transition text-center"
              style={{ backgroundColor: "var(--brand-indigo)" }}
            >
              Contact Support
            </a>
          </div>
        </aside>

        {/* ── Content ── */}
        <div ref={contentRef} className="flex-1 min-w-0 space-y-6 scroll-mt-8">

          {/* Section intro */}
          <div className="rounded-2xl p-6"
            style={{ backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)" }}>
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center"
                style={{ backgroundColor: `${active.accent}18` }}>
                <active.icon size={20} style={{ color: active.accent }} />
              </div>
              <span className="text-xs font-bold uppercase tracking-widest px-2.5 py-1 rounded-full"
                style={{ backgroundColor: `${active.accent}15`, color: active.accent }}>
                {active.badge}
              </span>
            </div>
            <h2 className="text-xl font-bold mb-2" style={{ color: "var(--text-primary)" }}>
              {active.label}
            </h2>
            <p className="text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              {active.description}
            </p>
          </div>

          {/* Video */}
          <div className="rounded-2xl overflow-hidden"
            style={{ backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)" }}>
            <div className="px-6 py-4 flex items-center gap-2"
              style={{ borderBottom: "1px solid var(--card-border)" }}>
              <Play size={14} style={{ color: "var(--brand-indigo)" }} />
              <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>
                Video Walkthrough
              </p>
            </div>
            <div className="p-6">
              <VideoEmbed
                videoId={VIDEO_IDS[active.id]}
                title={`${active.label} — FlexPass Creator Guide`}
              />
            </div>
          </div>

          {/* Steps */}
          <div className="rounded-2xl overflow-hidden"
            style={{ backgroundColor: "var(--card-bg)", border: "1px solid var(--card-border)" }}>
            <div className="px-6 py-4"
              style={{ borderBottom: "1px solid var(--card-border)" }}>
              <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>
                Step-by-Step
              </p>
            </div>
            <div className="p-6 space-y-3">
              {active.steps.map((step, i) => (
                <StepCard key={i} step={step} index={i} accent={active.accent} />
              ))}
            </div>
          </div>

          {/* Tips */}
          <TipBox tips={active.tips} />

          {/* Section navigation */}
          <div className="flex items-center justify-between pt-2">
            {(() => {
              const idx = sections.findIndex(s => s.id === activeId);
              const prev = sections[idx - 1];
              const next = sections[idx + 1];
              return (
                <>
                  {prev ? (
                    <button
                      onClick={() => switchSection(prev.id)}
                      className="flex items-center gap-2 text-sm font-medium px-4 py-2.5 rounded-xl transition"
                      style={{ color: "var(--text-secondary)", backgroundColor: "var(--surface-raised)", border: "1px solid var(--card-border)" }}
                    >
                      ← {prev.label}
                    </button>
                  ) : <div />}
                  {next ? (
                    <button
                      onClick={() => switchSection(next.id)}
                      className="flex items-center gap-2 text-sm font-bold px-4 py-2.5 rounded-xl text-white transition hover:opacity-90"
                      style={{ backgroundColor: next.accent }}
                    >
                      {next.label} →
                    </button>
                  ) : (
                    <Link
                      href="/create"
                      className="flex items-center gap-2 text-sm font-bold px-4 py-2.5 rounded-xl text-[#0E0D0D] hover:opacity-90 transition"
                      style={{ backgroundColor: "var(--brand-amber)" }}
                    >
                      Create your Event <ArrowRight size={14} />
                    </Link>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      </div>
    </div>
  );
}
