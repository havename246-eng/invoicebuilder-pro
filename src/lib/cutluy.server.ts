import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/**
 * CutLuy (Cambodian KHQR payments): the REST calls this app makes, and
 * verification of the webhooks CutLuy sends back. Server only — this reads
 * CUTLUY_API_KEY. Docs: https://cutluy.com/docs
 *
 * node:crypto runs on Workers too (wrangler.jsonc sets nodejs_compat) and
 * gives us timingSafeEqual, which WebCrypto lacks.
 */

const API_BASE = "https://cutluy.com";

/** Hosted checkout pages live here; anything else in checkout_url is refused. */
export const CHECKOUT_ORIGIN = API_BASE;

export const paymentSchema = z.object({
  id: z.string().min(1),
  /**
   * Only "paid" means money moved. "scanned" is just the customer opening the
   * QR in their banking app — never fulfil on it.
   */
  status: z.enum(["pending", "scanned", "paid", "expired", "failed"]),
  /** Decimal string, e.g. "1.50". */
  amount: z.string(),
  currency: z.string(),
  reference_id: z.string().nullish(),
  metadata: z.record(z.unknown()).nullish(),
  /** When it was paid (ISO 8601). */
  approved_at: z.string().nullish(),
  created_at: z.string().nullish(),
  /** ~5 minutes after created_at; the QR stops working then. */
  expires_at: z.string().nullish(),
  checkout_url: z.string().optional(),
  qr_string: z.string().optional(),
});
export type CutLuyPayment = z.infer<typeof paymentSchema>;

/**
 * A CutLuy call that didn't succeed. `code` is CutLuy's own error code
 * (quota_exceeded, unauthorized, account_suspended, rate_limited, …) when it
 * sent one; `status` is 0 when CutLuy couldn't be reached at all.
 */
export class CutLuyError extends Error {
  readonly status: number;
  readonly code: string;
  /** From Retry-After, on a 429 we didn't wait out ourselves. */
  readonly retryAfterS: number | undefined;

  constructor(status: number, code: string, message: string, retryAfterS?: number) {
    super(message);
    this.name = "CutLuyError";
    this.status = status;
    this.code = code;
    this.retryAfterS = retryAfterS;
  }
}

const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 8_000;
/**
 * The longest Retry-After we'll sit through inside one call. Past this the
 * error goes back to the caller with retryAfterS, rather than holding a
 * customer's click (or a webhook's waitUntil budget) open.
 */
const MAX_INLINE_WAIT_S = 5;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Exponential backoff with jitter: ~0.5s, ~1s, ~2s… */
const backoffMs = (attempt: number) => 500 * 2 ** (attempt - 1) * (0.75 + Math.random() / 2);

/** Retry-After is either delta-seconds or an HTTP date; the docs don't say which. */
function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value.trim())) return Number(value);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

/**
 * One CutLuy API call, retried on network errors, 5xx and short 429s.
 *
 * Every call made through here is safe to repeat: GETs trivially, and the one
 * POST (createPayment) always carries an idempotency_key, so a retry after a
 * lost response returns the same payment instead of charging twice.
 *
 * 401/402/403 and other 4xx are never retried — trying again won't fix them.
 */
async function cutluy(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
  const apiKey = process.env.CUTLUY_API_KEY;
  if (!apiKey) throw new CutLuyError(0, "not_configured", "CUTLUY_API_KEY is not set");

  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      if (attempt < MAX_ATTEMPTS) {
        await sleep(backoffMs(attempt));
        continue;
      }
      throw new CutLuyError(0, "network_error", `CutLuy unreachable: ${String(err)}`);
    }

    if (res.ok) return res.json();

    const err = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    const code = err.error ?? `http_${res.status}`;
    const message = err.message ?? `CutLuy ${method} ${path} failed (${res.status})`;

    if (res.status === 429) {
      // Honour Retry-After. With none given, fall back to backoff — never a
      // tight loop.
      const waitS = parseRetryAfter(res.headers.get("retry-after")) ?? backoffMs(attempt) / 1000;
      if (attempt < MAX_ATTEMPTS && waitS <= MAX_INLINE_WAIT_S) {
        await sleep(waitS * 1000);
        continue;
      }
      throw new CutLuyError(429, code, message, Math.ceil(waitS));
    }
    if (res.status >= 500 && attempt < MAX_ATTEMPTS) {
      await sleep(backoffMs(attempt));
      continue;
    }
    throw new CutLuyError(res.status, code, message);
  }
}

/**
 * Creates a USD payment. `idempotencyKey` must be unique to this one order:
 * CutLuy returns the existing payment if it has seen the key before.
 */
export async function createPayment(input: {
  amountCents: number;
  referenceId: string;
  idempotencyKey: string;
  metadata?: Record<string, unknown>;
}): Promise<CutLuyPayment> {
  const json = await cutluy("POST", "/v1/payments", {
    // A JSON number, as CutLuy expects. Whole cents divided by 100 always
    // serialises cleanly (499 / 100 → 4.99).
    amount: input.amountCents / 100,
    reference_id: input.referenceId,
    metadata: input.metadata,
    idempotency_key: input.idempotencyKey,
  });
  return paymentSchema.parse(json);
}

/** Reads one payment. Prefer webhooks; don't poll this in a loop. */
export async function getPayment(id: string): Promise<CutLuyPayment> {
  const json = await cutluy("GET", `/v1/payments/${encodeURIComponent(id)}`);
  return paymentSchema.parse(json);
}

/**
 * The store's most recent payments, newest first (CutLuy allows up to 100 and
 * has no paging). Items CutLuy describes differently than expected are
 * skipped rather than failing the whole list. List items carry no metadata.
 */
export async function listRecentPayments(limit = 100): Promise<CutLuyPayment[]> {
  const json = (await cutluy("GET", `/v1/payments?limit=${limit}`)) as { data?: unknown };
  if (!Array.isArray(json.data)) throw new CutLuyError(200, "bad_response", "No data array");
  return json.data.flatMap((item) => {
    const parsed = paymentSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Whole cents from CutLuy's decimal string, or NaN. "4.99" → 499. */
export function amountToCents(amount: string): number {
  return /^\d+(\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount) * 100) : Number.NaN;
}

/** How far a delivery's signed timestamp may be from our clock. */
const SIGNATURE_TOLERANCE_S = 5 * 60;

export type SignatureCheck = { ok: true } | { ok: false; reason: string };

/**
 * Checks an X-CutLuy-Signature header ("t=<unix>,v1=<hex>") against the
 * request body exactly as it arrived.
 *
 * The HMAC covers `${t}.` followed by the raw body bytes, so this must run
 * before anything parses the body — JSON.parse + JSON.stringify changes bytes
 * (key order, spacing, escapes) and the signature would never match. The
 * timestamp is inside the HMAC, so an attacker can't refresh it to replay an
 * old delivery past the tolerance window.
 *
 * Several v1 values are accepted, in case CutLuy signs with two secrets while
 * rotating them (its docs only ever show one).
 */
export function verifyWebhookSignature(
  rawBody: Uint8Array,
  header: string | null,
  secret: string,
  nowS = Math.floor(Date.now() / 1000),
): SignatureCheck {
  if (!header) return { ok: false, reason: "missing X-CutLuy-Signature" };

  let t: string | undefined;
  const candidates: string[] = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === "t") t = value;
    else if (key === "v1") candidates.push(value);
  }
  if (!t || !/^\d{1,12}$/.test(t) || candidates.length === 0) {
    return { ok: false, reason: "malformed X-CutLuy-Signature" };
  }

  const ageS = nowS - Number(t);
  if (ageS > SIGNATURE_TOLERANCE_S) return { ok: false, reason: `timestamp is ${ageS}s old` };
  if (ageS < -SIGNATURE_TOLERANCE_S) return { ok: false, reason: "timestamp is in the future" };

  const expected = createHmac("sha256", secret).update(`${t}.`).update(rawBody).digest();
  const matches = candidates.some((hex) => {
    // A length check leaks nothing about the secret; timingSafeEqual needs
    // equal lengths and would throw otherwise.
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) return false;
    return timingSafeEqual(Buffer.from(hex, "hex"), expected);
  });
  return matches ? { ok: true } : { ok: false, reason: "signature mismatch" };
}

/**
 * The webhook body: an event envelope. Its data is checked per event type,
 * because the docs don't describe every event (the dashboard's "Send test"
 * included).
 */
export const webhookEventSchema = z.object({
  /** The event's own id (not the payment's). */
  id: z.string(),
  type: z.string(),
  data: z.unknown(),
});
export type CutLuyWebhookEvent = z.infer<typeof webhookEventSchema>;

/**
 * data for the payment.* events. Loose on purpose: the handler validates the
 * payment fully, and fetches it from CutLuy if the event's copy is incomplete.
 */
export const paymentEventDataSchema = z.object({
  payment: z.object({ id: z.string().min(1) }).passthrough(),
});
export type PaymentEventData = z.infer<typeof paymentEventDataSchema>;
