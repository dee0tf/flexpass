// Cleans an email address before it's stored or sent to.
//
// 1. Unicode NFKC normalisation turns "fancy font" text back into plain
//    letters. Stylised-text keyboards and copy-paste from social bios produce
//    addresses like 𝒋𝒐𝒉𝒏@𝒈𝒎𝒂𝒊𝒍.𝒄𝒐𝒎 (Mathematical Alphanumeric Symbols) or
//    ｊｏｈｎ＠ｇｍａｉｌ．ｃｏｍ (fullwidth). They look normal and pass a
//    \s-based regex, but Resend rejects non-ASCII recipients, so the buyer
//    gets a ticket and never receives it. NFKC maps all of these to ASCII.
// 2. Strips invisible characters (zero-width space/joiners, BOM, word joiner,
//    soft hyphen) that a mobile keyboard or a copy-paste can silently insert.
// 3. Trims ordinary leading/trailing whitespace.
//
// Built from char codes (not literal escapes in a character class) so the
// invisible characters themselves never have to appear in this file's source.
const INVISIBLE_CODEPOINTS = [0x200b, 0x200c, 0x200d, 0xfeff, 0x2060, 0x00ad];
const INVISIBLE_CHARS = new RegExp(
  `[${INVISIBLE_CODEPOINTS.map(c => String.fromCharCode(c)).join("")}]`,
  "g"
);

export function sanitizeEmail(value: string): string {
  return value.normalize("NFKC").replace(INVISIBLE_CHARS, "").trim();
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ASCII_ONLY = /^[\x21-\x7E]+$/;

/**
 * True for an address we can actually deliver to: the usual shape check plus
 * plain ASCII only, which is what the email provider accepts. Run it on an
 * already-sanitized value. Anything still non-ASCII after sanitizeEmail
 * (accented letters, emoji) is rejected up front rather than silently
 * creating a ticket that can never be emailed.
 */
export function isDeliverableEmail(value: string): boolean {
  return EMAIL_SHAPE.test(value) && ASCII_ONLY.test(value);
}

/** True when sanitizeEmail changed more than surrounding whitespace. */
export function emailWasConverted(raw: unknown, cleaned: string): boolean {
  return typeof raw === "string" && raw.trim() !== cleaned;
}

export const UNDELIVERABLE_EMAIL_MESSAGE =
  "Please type your email in plain letters (a–z, 0–9). Special fonts or symbols can't receive tickets.";
