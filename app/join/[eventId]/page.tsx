import { createClient } from "@supabase/supabase-js";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import Logo from "@/components/Logo";
import JoinForm from "./JoinForm";

// Public page behind the venue QR poster: people at an event leave their
// details to hear about future events from FlexPass and the organiser.

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const revalidate = 300;

async function getEvent(id: string) {
  if (!UUID_RE.test(id)) return null;
  const { data } = await supabase
    .from("events")
    .select("id, title, organizer_name")
    .eq("id", id)
    .single();
  return data;
}

export async function generateMetadata({ params }: { params: Promise<{ eventId: string }> }): Promise<Metadata> {
  const { eventId } = await params;
  const event = await getEvent(eventId);
  return {
    title: event ? `Join FlexPass at ${event.title.trim()}` : "Join FlexPass",
    robots: { index: false },
  };
}

export default async function JoinPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const event = await getEvent(eventId);
  if (!event) notFound();

  return (
    <div className="min-h-screen flex items-center justify-center p-4" style={{ backgroundColor: "var(--background)" }}>
      <div className="w-full max-w-md">
        <div className="flex justify-center mb-8">
          <Logo size={44} variant="gradient" />
        </div>
        <JoinForm
          eventId={event.id}
          eventTitle={event.title.trim()}
          organizer={(event.organizer_name || "").trim() || "the organiser"}
        />
      </div>
    </div>
  );
}
