import {
  CHECKOUT_ORIGIN,
  CutLuyError,
  amountToCents,
  createPayment,
  listRecentPayments,
  type CutLuyPayment,
} from "./cutluy.server";
import {
  lookupUser,
  serviceAccount,
  setCustomAttributes,
  type FirebaseUserRecord,
} from "./firebase/server";

/**
 * Pro upgrades paid by KHQR through CutLuy. QR payments can't be charged
 * again automatically, so Pro is prepaid time: each paid payment pushes the
 * account's Pro end date out by its plan's length.
 *
 * Server only. The prices here are the ones charged; keep the Pricing
 * section's displayed prices in step with them.
 */

export const PRO_PLANS = {
  monthly: { cents: 499, months: 1 },
  yearly: { cents: 3900, months: 12 },
} as const;
export type ProPlan = keyof typeof PRO_PLANS;

export const isProPlan = (value: unknown): value is ProPlan =>
  typeof value === "string" && Object.hasOwn(PRO_PLANS, value);

export type CheckoutResult =
  { ok: true; checkoutUrl: string } | { ok: false; error: string; retryAfterSeconds?: number };

/**
 * Every payment CutLuy creates counts against the plan's quota (the free plan
 * allows 50 per 30 days), whether or not it's ever paid. So one account may
 * leave at most this many checkouts unpaid in a rolling day.
 */
export const MAX_UNPAID_CHECKOUTS_PER_DAY = 3;
/** Reuse an open checkout only if the customer still has this long to pay. */
const MIN_REUSE_LIFETIME_MS = 2 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** CutLuy's QRs last ~5 minutes; used when a payment doesn't say. */
const DEFAULT_LIFETIME_MS = 5 * 60_000;

/**
 * reference_id is `pro_<plan>_<uid>_<12 hex>`. List items carry no metadata,
 * so this is how an account's recent checkouts are found again. The fixed-
 * length suffix makes the uid unambiguous, whatever characters it contains.
 */
const REFERENCE = /^pro_(monthly|yearly)_(.+)_([0-9a-f]{12})$/;
const newReference = (plan: ProPlan, uid: string) =>
  `pro_${plan}_${uid}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

const timeOf = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NaN);

/**
 * Starts a checkout and returns CutLuy's hosted payment page.
 *
 * Protects the CutLuy quota, using CutLuy's own payment list as the record
 * (so nothing here writes to the account, and can't race grantProForPayment):
 *   - an unpaid checkout for the same plan that's still open is handed back
 *     instead of creating another (a reload, or coming back from the page);
 *   - past MAX_UNPAID_CHECKOUTS_PER_DAY unpaid ones, no new checkout starts.
 * The button that calls this also disables itself while it waits, so a
 * double-click doesn't start two.
 *
 * The reference is also the idempotency key, so createPayment's automatic
 * retries can't create a second payment.
 */
export async function startProCheckout(uid: string, plan: ProPlan): Promise<CheckoutResult> {
  try {
    const now = Date.now();
    const mine = (await listRecentPayments()).flatMap((payment) => {
      const ref = REFERENCE.exec(payment.reference_id ?? "");
      return ref && ref[2] === uid ? [{ payment, plan: ref[1] }] : [];
    });

    const open = mine.find(({ payment: p, plan: forPlan }) => {
      if (forPlan !== plan || (p.status !== "pending" && p.status !== "scanned")) return false;
      const expires = timeOf(p.expires_at) || timeOf(p.created_at) + DEFAULT_LIFETIME_MS;
      return expires - now > MIN_REUSE_LIFETIME_MS;
    });
    if (open?.payment.checkout_url) return { ok: true, checkoutUrl: checked(open.payment) };

    // Without a created_at the age is unknown; such items aren't counted, so
    // a change on CutLuy's side can't lock real customers out.
    const unpaidToday = mine.filter(
      ({ payment: p }) => p.status !== "paid" && now - timeOf(p.created_at) < DAY_MS,
    ).length;
    if (unpaidToday >= MAX_UNPAID_CHECKOUTS_PER_DAY) {
      console.warn(`Pro checkout refused: ${unpaidToday} unpaid checkouts today for ${uid}`);
      return {
        ok: false,
        error:
          "You've started several checkouts today without completing one. " +
          "Please try again tomorrow.",
      };
    }

    const reference = newReference(plan, uid);
    const payment = await createPayment({
      amountCents: PRO_PLANS[plan].cents,
      referenceId: reference,
      idempotencyKey: reference,
      // Read back by grantProForPayment. CutLuy only ever sees an opaque uid.
      metadata: { uid, plan },
    });
    return { ok: true, checkoutUrl: checked(payment) };
  } catch (err) {
    return checkoutError(err);
  }
}

/** The page sends the customer to this URL, so make sure it's really CutLuy's. */
function checked(payment: CutLuyPayment): string {
  const url = payment.checkout_url;
  if (!url || new URL(url).origin !== CHECKOUT_ORIGIN) {
    throw new Error(`CutLuy returned an unexpected checkout_url for payment ${payment.id}`);
  }
  return url;
}

const UNAVAILABLE = "Payments are temporarily unavailable. Please try again later.";
const TRY_AGAIN = "Couldn't start checkout. Please try again.";

/**
 * What the customer is told when checkout can't start. Problems that are ours
 * to fix (bad key, quota, suspended account) get a loud server log and a
 * neutral message, never the details.
 */
function checkoutError(err: unknown): CheckoutResult {
  if (!(err instanceof CutLuyError)) {
    console.error("Pro checkout failed:", err);
    return { ok: false, error: TRY_AGAIN };
  }
  const tag = `CutLuy ${err.status} ${err.code}`;

  switch (err.status) {
    case 402: // quota_exceeded
      console.error(
        `${tag}: payment quota used up. No checkout works until the CutLuy plan renews or is ` +
          "upgraded; GET /v1/usage shows when the period ends.",
      );
      return { ok: false, error: UNAVAILABLE };
    case 401: // unauthorized
      console.error(`${tag}: CUTLUY_API_KEY was rejected. Check the Worker secret.`);
      return { ok: false, error: UNAVAILABLE };
    case 403: // account_suspended
      console.error(`${tag}: the CutLuy account is suspended. Contact CutLuy support.`);
      return { ok: false, error: UNAVAILABLE };
    case 429: {
      // createPayment already waited out short Retry-Afters; this one is long.
      const s = err.retryAfterS ?? 60;
      return {
        ok: false,
        error: `Checkout is busy right now. Please try again in ${s} second${s === 1 ? "" : "s"}.`,
        retryAfterSeconds: s,
      };
    }
    case 0:
      console.error(`${tag}: ${err.message}`);
      return { ok: false, error: err.code === "not_configured" ? UNAVAILABLE : TRY_AGAIN };
    default:
      console.error(`${tag}: ${err.message}`);
      return { ok: false, error: TRY_AGAIN };
  }
}

/** Stored in the account's Firebase custom claims as { pro: … }. */
type ProClaim = {
  /** Unix seconds. Pro while this is in the future. */
  until: number;
  /** Ids of the most recent payments already applied, for idempotency. */
  payments: string[];
};

/** Kept small: custom claims are capped at 1000 bytes in total. */
const REMEMBERED_PAYMENTS = 10;
const CLAIMS_LIMIT_BYTES = 1000;

function readClaims(json: string | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = json ? JSON.parse(json) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function readProClaim(value: unknown): ProClaim {
  const v = (value ?? {}) as Partial<ProClaim>;
  return {
    until: typeof v.until === "number" ? v.until : 0,
    payments: Array.isArray(v.payments) ? v.payments.filter((p) => typeof p === "string") : [],
  };
}

/** Adds calendar months, clamping the day: Jan 31 + 1 month → Feb 28/29. */
function addMonths(fromS: number, months: number): number {
  const d = new Date(fromS * 1000);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return Math.floor(d.getTime() / 1000);
}

/**
 * Whether grantProForPayment has applied this payment to the account yet,
 * for the page a customer lands on after paying. Reads only the account's
 * own claims (already fetched by sessionAccount); never calls CutLuy.
 */
export function paymentApplied(user: FirebaseUserRecord, paymentId: string): boolean {
  return readProClaim(readClaims(user.customAttributes).pro).payments.includes(paymentId);
}

export type GrantResult =
  | "granted"
  | "already_granted"
  | "not_paid"
  | "not_a_pro_order"
  | "amount_mismatch"
  | "unknown_user";

/**
 * Applies a paid payment to its account's Pro time. Safe to call any number
 * of times for the same payment: the payment id is recorded alongside the new
 * end date, in the same write, and a payment already recorded is skipped.
 *
 * Two deliveries of the same event racing each other both read the same
 * claims and write the same result, so the time is still added only once. (Two
 * different payments for one account landing within the same instant could
 * lose one update; Firebase Auth has no compare-and-set. If that ever matters,
 * move this to a database with a unique key on the payment id.)
 *
 * Throws on infrastructure failures, so the caller can retry.
 */
export async function grantProForPayment(payment: CutLuyPayment): Promise<GrantResult> {
  if (payment.status !== "paid") return "not_paid";

  const { uid, plan } = payment.metadata ?? {};
  if (typeof uid !== "string" || !uid || !isProPlan(plan)) {
    // A payment this app didn't create (e.g. the dashboard's "Send test").
    return "not_a_pro_order";
  }
  if (payment.currency !== "USD" || amountToCents(payment.amount) !== PRO_PLANS[plan].cents) {
    return "amount_mismatch";
  }

  const sa = serviceAccount();
  if (!sa) throw new Error("Firebase service account isn't configured");
  const user = await lookupUser(sa, uid);
  if (!user) return "unknown_user";

  const claims = readClaims(user.customAttributes);
  const pro = readProClaim(claims.pro);
  if (pro.payments.includes(payment.id)) return "already_granted";

  // Extend from whichever is later: the current end date (renewing early) or
  // when the customer actually paid (lapsed, or a delayed delivery).
  const approvedMs = payment.approved_at ? Date.parse(payment.approved_at) : Number.NaN;
  const paidAtS = Number.isNaN(approvedMs)
    ? Math.floor(Date.now() / 1000)
    : Math.floor(approvedMs / 1000);
  const next: ProClaim = {
    until: addMonths(Math.max(pro.until, paidAtS), PRO_PLANS[plan].months),
    payments: [...pro.payments, payment.id].slice(-REMEMBERED_PAYMENTS),
  };
  while (
    JSON.stringify({ ...claims, pro: next }).length > CLAIMS_LIMIT_BYTES &&
    next.payments.length > 1
  ) {
    next.payments.shift();
  }

  await setCustomAttributes(sa, uid, { ...claims, pro: next });
  return "granted";
}
