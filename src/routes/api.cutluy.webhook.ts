import { createFileRoute } from "@tanstack/react-router";
import {
  CutLuyError,
  getPayment,
  paymentEventDataSchema,
  paymentSchema,
  verifyWebhookSignature,
  webhookEventSchema,
  type CutLuyPayment,
  type CutLuyWebhookEvent,
  type PaymentEventData,
} from "@/lib/cutluy.server";
import { grantProForPayment, type GrantResult } from "@/lib/pro.server";

/**
 * CutLuy webhook endpoint: POST /api/cutluy/webhook. Register this URL, on
 * the production domain, in the CutLuy dashboard → Webhooks, and store that
 * endpoint's signing secret as CUTLUY_WEBHOOK_SECRET.
 *
 * Order matters here:
 *   1. read the body as raw bytes — nothing has parsed it, and nothing may
 *      before the signature is checked;
 *   2. verify the HMAC (constant time) and the timestamp (≤ 5 minutes old);
 *   3. only then parse the JSON;
 *   4. answer 200 at once and do the real work after the response.
 *
 * Anything non-2xx is retried by CutLuy (exponential backoff, up to 8 times),
 * so this returns non-2xx only for deliveries it can't or won't accept.
 */

/** CutLuy sends small JSON events; anything bigger isn't one of them. */
const MAX_BODY_BYTES = 64 * 1024;

const reply = (status: number, body = "") =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

export const Route = createFileRoute("/api/cutluy/webhook")({
  // Works at runtime; only the type is missing. @tanstack/react-start adds
  // `server` to router-core 1.171.35, but the app's react-router 1.170.45 uses
  // router-core 1.171.38 (`npm ls @tanstack/router-core`). Once the two are
  // deduped this directive errors as unused, and can go.
  // @ts-expect-error -- see above
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const secret = process.env.CUTLUY_WEBHOOK_SECRET;
        if (!secret) {
          // Non-2xx on purpose: CutLuy keeps retrying until the secret is set.
          console.error("CUTLUY_WEBHOOK_SECRET isn't set; refusing CutLuy webhook.");
          return reply(503, "Webhook not configured");
        }

        // 1. The body exactly as CutLuy sent it.
        if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return reply(413);
        const raw = new Uint8Array(await request.arrayBuffer());
        if (raw.byteLength > MAX_BODY_BYTES) return reply(413);

        // 2. Signature and freshness.
        const check = verifyWebhookSignature(
          raw,
          request.headers.get("x-cutluy-signature"),
          secret,
        );
        if (!check.ok) {
          console.warn(`CutLuy webhook rejected: ${check.reason}`);
          return reply(400, "Invalid signature");
        }

        // 3. Authentic, so now it's safe to parse.
        let event: CutLuyWebhookEvent;
        try {
          event = webhookEventSchema.parse(JSON.parse(new TextDecoder().decode(raw)));
        } catch {
          // Signed by CutLuy but not an event envelope. Fail it, so it shows
          // up as a failed delivery in the dashboard and can be resent once fixed.
          console.error("CutLuy webhook: signed body isn't an event this app understands.");
          return reply(400, "Unrecognised event");
        }

        // X-CutLuy-Event isn't covered by the signature; the signed body's
        // type is the one acted on.
        const headerType = request.headers.get("x-cutluy-event");
        if (headerType && headerType !== event.type) {
          console.warn(
            `CutLuy webhook: header says ${headerType}, signed body says ${event.type}.`,
          );
        }

        if (!event.type.startsWith("payment.")) {
          // An event type the docs don't list, such as whatever the
          // dashboard's "Send test" sends. Its signature checked out, which
          // is what a test proves, so acknowledge it.
          console.info(`CutLuy webhook: ${event.type} (event ${event.id}) acknowledged.`);
          return reply(200, "ok");
        }

        const data = paymentEventDataSchema.safeParse(event.data);
        if (!data.success) {
          console.error(`CutLuy webhook: ${event.type} (event ${event.id}) has no payment id.`);
          return reply(400, "Unrecognised event");
        }

        if (event.type === "payment.completed") {
          runAfterResponse(request, fulfil(event, data.data));
        } else {
          // payment.scanned / .expired / .failed: nothing to fulfil. "scanned"
          // only means the QR was opened in a banking app — not paid.
          console.info(`CutLuy ${event.type}: payment ${data.data.payment.id}`);
        }

        // 4. Acknowledge now.
        return reply(200, "ok");
      },
      // Anything else would fall through to rendering an empty app page.
      ANY: () =>
        new Response("Method not allowed", {
          status: 405,
          headers: { Allow: "POST", "Cache-Control": "no-store" },
        }),
    },
  },
});

/**
 * Keeps `work` running after the response has gone. On Workers the isolate is
 * torn down once the response is sent unless it's handed to waitUntil (which
 * allows ~30 s more). Nitro puts waitUntil on the request on Workers, and srvx
 * does on the Node dev server.
 */
function runAfterResponse(request: Request, work: Promise<void>) {
  const req = request as Request & { waitUntil?: (promise: Promise<unknown>) => void };
  if (typeof req.waitUntil === "function") req.waitUntil(work);
  // Without it, a long-lived Node process finishes the promise anyway.
  // fulfil() never rejects, so there's no unhandled rejection to catch.
}

const FULFIL_ATTEMPTS = 3;

/**
 * Grants Pro for a completed payment. Idempotent — grantProForPayment records
 * the payment id — so a duplicate delivery, or a resend from the dashboard,
 * is harmless.
 *
 * The 200 has already been sent, so CutLuy won't retry if this fails: it
 * retries itself a few times, then logs exactly what to resend.
 */
async function fulfil(event: CutLuyWebhookEvent, data: PaymentEventData): Promise<void> {
  const paymentId = data.payment.id;
  const label = `CutLuy payment ${paymentId} (event ${event.id})`;

  for (let attempt = 1; attempt <= FULFIL_ATTEMPTS; attempt++) {
    try {
      const payment = await completedPayment(data);
      if (!payment) {
        // CutLuy has no such payment: a test event with a made-up id.
        console.warn(`${label}: not found at CutLuy, nothing to grant.`);
        return;
      }
      logResult(label, await grantProForPayment(payment));
      return;
    } catch (err) {
      console.error(`CutLuy payment ${paymentId}: fulfilment attempt ${attempt} failed:`, err);
      if (attempt < FULFIL_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (attempt - 1)));
      }
    }
  }
  console.error(
    `CutLuy payment ${paymentId} is PAID but Pro was NOT granted. Fix the error above, then ` +
      `resend event ${event.id} from the CutLuy dashboard → Webhooks.`,
  );
}

/**
 * The payment as the signed event describes it. CutLuy's API is asked only if
 * the event's copy doesn't parse, doesn't say "paid", or leaves metadata out
 * altogether (null metadata is an answer: not one of our orders). Null if
 * CutLuy has never heard of the payment.
 */
async function completedPayment(data: PaymentEventData): Promise<CutLuyPayment | null> {
  const fromEvent = paymentSchema.safeParse(data.payment);
  if (fromEvent.success && fromEvent.data.status === "paid" && "metadata" in data.payment) {
    return fromEvent.data;
  }
  try {
    return await getPayment(data.payment.id);
  } catch (err) {
    if (err instanceof CutLuyError && err.status === 404) return null;
    throw err;
  }
}

function logResult(label: string, result: GrantResult) {
  const line = `${label}: ${result}`;
  switch (result) {
    case "granted":
    case "already_granted":
      console.info(line);
      break;
    case "not_a_pro_order": // e.g. the dashboard's "Send test"
      console.warn(line);
      break;
    default: // not_paid, amount_mismatch, unknown_user: needs a look
      console.error(line);
  }
}
