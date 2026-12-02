import { createHmac, timingSafeEqual } from 'crypto';

// Signs an email address so an unsubscribe link only works for the inbox it
// was sent to. The key is derived from the service-role secret (server-only),
// so no new environment variable is needed.
function key(): string {
  const secret = process.env.UNSUBSCRIBE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('No signing secret configured');
  return `flexpass-unsubscribe:${secret}`;
}

export function unsubscribeToken(email: string): string {
  return createHmac('sha256', key()).update(email.trim().toLowerCase()).digest('base64url');
}

export function verifyUnsubscribeToken(email: string, token: string): boolean {
  try {
    const expected = Buffer.from(unsubscribeToken(email));
    const given = Buffer.from(String(token));
    return expected.length === given.length && timingSafeEqual(expected, given);
  } catch {
    return false;
  }
}
