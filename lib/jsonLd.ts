/**
 * Serialise structured data for a <script type="application/ld+json"> tag.
 *
 * JSON.stringify alone is NOT safe inside a script tag: a host-written event
 * title or description containing "</script><script>…" would close the tag
 * and run as code for every visitor. Escaping <, > and & (plus the two
 * Unicode line separators) as JSON unicode escapes keeps the JSON identical
 * for search engines while making it impossible to break out of the tag.
 */
const UNSAFE: Record<string, string> = {
  "<": "\\u003c",
  ">": "\\u003e",
  "&": "\\u0026",
  " ": "\\u2028",
  " ": "\\u2029",
};
const UNSAFE_RE = new RegExp("[<>&\\u2028\\u2029]", "g");

export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(UNSAFE_RE, ch => UNSAFE[ch]);
}
