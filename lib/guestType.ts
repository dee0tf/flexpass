/** What a venue sign-up is there as. "other" comes with their own words. */
export const GUEST_TYPES = ["student", "volunteer", "other"] as const;
export type GuestType = (typeof GUEST_TYPES)[number];
export const GUEST_TYPE_OTHER_MAX = 60;

export function isGuestType(v: unknown): v is GuestType {
  return typeof v === "string" && (GUEST_TYPES as readonly string[]).includes(v);
}

/** "Student", "Volunteer", their own words for Other, or "" for older sign-ups. */
export function guestTypeLabel(type: string | null | undefined, other: string | null | undefined): string {
  if (type === "student") return "Student";
  if (type === "volunteer") return "Volunteer";
  if (type === "other") return other?.trim() || "Other";
  return "";
}
