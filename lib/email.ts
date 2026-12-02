import { Resend } from 'resend';
import { logPaymentEvent } from './logPaymentEvent';

/**
 * Single entry point for all outgoing email.
 *
 * Resend is the primary provider. Its free plan caps sending at 100/day and
 * 3,000/month; when Resend reports a quota error — or keeps failing with a
 * transient error (rate limit, 5xx, network) — the same message is sent
 * through Brevo instead (free plan: 300/day). Brevo is only used if
 * BREVO_API_KEY is set; otherwise the Resend error is returned unchanged.
 *
 * Validation errors (bad address, etc.) are NOT retried on Brevo: they'd
 * fail there too, and the caller needs to see the real error.
 */

export type EmailMessage = {
  from: string; // "Name <address@domain>"
  to: string[];
  subject: string;
  html: string;
};

export type EmailProvider = 'resend' | 'brevo';

export type SendResult = {
  data: { id: string; provider: EmailProvider } | null;
  error: { name: string; message: string; provider: EmailProvider } | null;
};

const resend = new Resend(process.env.RESEND_API_KEY);

const QUOTA_ERRORS = new Set(['daily_quota_exceeded', 'monthly_quota_exceeded', 'email_above_quota']);
const TRANSIENT_ERRORS = new Set(['rate_limit_exceeded', 'application_error', 'internal_server_error', 'service_unavailable', 'network_error']);
const RESEND_ATTEMPTS = 3;
const BATCH_LIMIT = 100; // Resend batch.send max per call

// Once Resend says the quota is used up, skip it on this warm server
// instance until the quota resets, instead of paying a failed round-trip
// on every email. Daily quota resets at UTC midnight.
let resendBlockedUntil = 0;
function blockResend(errorName: string) {
  const now = new Date();
  const nextUtcMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  // Monthly quota: re-check hourly rather than guess the billing cycle.
  resendBlockedUntil = errorName === 'daily_quota_exceeded' ? nextUtcMidnight : Date.now() + 60 * 60 * 1000;
}

const brevoEnabled = () => !!process.env.BREVO_API_KEY;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

type RawError = { name?: string; message?: string; statusCode?: number | null } | null;

function classify(err: RawError): 'quota' | 'transient' | 'permanent' {
  const name = err?.name || '';
  if (QUOTA_ERRORS.has(name)) return 'quota';
  if (TRANSIENT_ERRORS.has(name) || (err?.statusCode ?? 0) >= 500) return 'transient';
  return 'permanent';
}

function parseFrom(from: string): { name?: string; email: string } {
  const m = from.match(/^\s*(.*?)\s*<\s*([^>]+)\s*>\s*$/);
  return m ? { name: m[1] || undefined, email: m[2] } : { email: from.trim() };
}

async function sendViaBrevo(msg: EmailMessage): Promise<SendResult> {
  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': process.env.BREVO_API_KEY!,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: parseFrom(msg.from),
        to: msg.to.map(email => ({ email })),
        subject: msg.subject,
        htmlContent: msg.html,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        data: null,
        error: { name: body.code || `http_${res.status}`, message: body.message || `Brevo returned ${res.status}`, provider: 'brevo' },
      };
    }
    return { data: { id: body.messageId || '', provider: 'brevo' }, error: null };
  } catch (err) {
    return { data: null, error: { name: 'network_error', message: err instanceof Error ? err.message : String(err), provider: 'brevo' } };
  }
}

async function fallBackToBrevo(msg: EmailMessage, resendError: RawError): Promise<SendResult> {
  const result = await sendViaBrevo(msg);
  await logPaymentEvent({
    source: 'email',
    eventType: result.error ? 'email_fallback_failed' : 'email_sent_via_fallback',
    status: result.error ? 'error' : 'success',
    email: msg.to.join(', '),
    message: result.error
      ? `Resend: ${resendError?.name}; Brevo: ${result.error.message}`
      : `Resend unavailable (${resendError?.name}) — sent via Brevo`,
    metadata: { subject: msg.subject.slice(0, 150), resendError: resendError?.name ?? null, brevoMessageId: result.data?.id ?? null },
  });
  return result;
}

const toResult = (err: RawError): SendResult => ({
  data: null,
  error: { name: err?.name || 'unknown_error', message: err?.message || 'Unknown error', provider: 'resend' },
});

/** Send one email: Resend first, Brevo when Resend is out of quota or keeps failing. */
export async function sendEmail(msg: EmailMessage): Promise<SendResult> {
  const quotaBlocked = Date.now() < resendBlockedUntil;
  if (quotaBlocked && brevoEnabled()) {
    return fallBackToBrevo(msg, { name: 'daily_quota_exceeded', message: 'Resend quota exhausted earlier on this instance' });
  }

  let lastError: RawError = null;
  for (let attempt = 1; attempt <= RESEND_ATTEMPTS; attempt++) {
    try {
      const { data, error } = await resend.emails.send(msg);
      if (!error) return { data: { id: data?.id || '', provider: 'resend' }, error: null };
      lastError = error;
    } catch (err) {
      lastError = { name: 'network_error', message: err instanceof Error ? err.message : String(err) };
    }

    const kind = classify(lastError);
    if (kind === 'permanent') return toResult(lastError);
    if (kind === 'quota') {
      blockResend(lastError?.name || '');
      break;
    }
    if (attempt < RESEND_ATTEMPTS) await sleep(attempt * 750);
  }

  return brevoEnabled() ? fallBackToBrevo(msg, lastError) : toResult(lastError);
}

/**
 * Send many separate emails (one recipient each, e.g. an announcement).
 * Uses Resend's batch API — up to 100 emails per request, which keeps big
 * sends well under the 10 requests/second rate limit. Returns one result per
 * message, in order.
 */
export async function sendEmailBatch(messages: EmailMessage[]): Promise<SendResult[]> {
  const results: SendResult[] = new Array(messages.length);

  for (let start = 0; start < messages.length; start += BATCH_LIMIT) {
    const chunk = messages.slice(start, start + BATCH_LIMIT);
    let batchError: RawError = null;

    if (Date.now() >= resendBlockedUntil) {
      for (let attempt = 1; attempt <= RESEND_ATTEMPTS; attempt++) {
        try {
          const { data, error } = await resend.batch.send(chunk);
          if (!error) {
            const ids = data?.data ?? [];
            chunk.forEach((_, i) => { results[start + i] = { data: { id: ids[i]?.id || '', provider: 'resend' }, error: null }; });
            batchError = null;
            break;
          }
          batchError = error;
        } catch (err) {
          batchError = { name: 'network_error', message: err instanceof Error ? err.message : String(err) };
        }
        const kind = classify(batchError);
        if (kind !== 'transient') break;
        if (attempt < RESEND_ATTEMPTS) await sleep(attempt * 750);
      }
    } else {
      batchError = { name: 'daily_quota_exceeded', message: 'Resend quota exhausted earlier on this instance' };
    }

    if (!batchError) continue;

    const kind = classify(batchError);
    if (kind === 'quota') blockResend(batchError.name || '');

    // A batch is all-or-nothing on Resend, so one bad address can reject
    // the whole chunk: resend those individually so the good ones still go
    // out. Quota/transient failures go to Brevo, 5 at a time.
    for (let i = 0; i < chunk.length; i += 5) {
      const slice = chunk.slice(i, i + 5);
      const sent = await Promise.all(slice.map(msg =>
        kind === 'permanent' ? sendEmail(msg)
          : brevoEnabled() ? fallBackToBrevo(msg, batchError)
          : Promise.resolve(toResult(batchError))
      ));
      sent.forEach((r, j) => { results[start + i + j] = r; });
    }
  }

  return results;
}
