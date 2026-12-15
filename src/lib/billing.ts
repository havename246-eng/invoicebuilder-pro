import { createServerFn } from "@tanstack/react-start";
import { PRO_ENABLED, YEARLY_PLAN_ENABLED } from "./pro";
import {
  isProPlan,
  paymentApplied,
  startProCheckout,
  type CheckoutResult,
  type ProPlan,
} from "./pro.server";
import { isSameOrigin, sessionAccount } from "./session.server";

export type { CheckoutResult, ProPlan } from "./pro.server";

/**
 * Starts a Pro checkout for the signed-in account and returns CutLuy's hosted
 * payment page, for the browser to navigate to:
 *
 *   const res = await startProCheckoutFn({ data: "yearly" });
 *   if (res.ok) window.location.assign(res.checkoutUrl);
 *   else toast.error(res.error);
 *
 * The client only picks a plan; the price comes from PRO_PLANS on the server.
 * Pro is granted later, by the webhook in routes/api.cutluy.webhook.ts, never
 * by the customer arriving back on the site.
 */
export const startProCheckoutFn = createServerFn({ method: "POST" })
  .validator((plan: ProPlan) => {
    if (!isProPlan(plan)) throw new Error("Unknown plan");
    return plan;
  })
  .handler(async ({ data: plan }): Promise<CheckoutResult> => {
    // Hiding the button isn't enough: the endpoint is callable directly.
    if (!PRO_ENABLED) return { ok: false, error: "Pro isn't available yet." };
    if (plan === "yearly" && !YEARLY_PLAN_ENABLED) {
      return { ok: false, error: "The yearly plan isn't available yet." };
    }
    if (!isSameOrigin()) return { ok: false, error: "Request blocked." };
    const account = await sessionAccount();
    if (!account) return { ok: false, error: "Sign in to upgrade to Pro." };
    return startProCheckout(account.localId, plan);
  });

/**
 * Has this payment switched Pro on for the signed-in account yet? Polled for
 * a short while by the page CutLuy sends the customer back to, because the
 * webhook that grants Pro may land a few seconds before or after they do.
 * Checks this site's own record only; CutLuy isn't asked.
 */
export const proPaymentAppliedFn = createServerFn({ method: "GET" })
  .validator((paymentId: string) => {
    if (typeof paymentId !== "string" || !/^[\w-]{1,200}$/.test(paymentId)) {
      throw new Error("Bad payment id");
    }
    return paymentId;
  })
  .handler(async ({ data: paymentId }): Promise<{ applied: boolean }> => {
    const account = await sessionAccount();
    return { applied: !!account && paymentApplied(account, paymentId) };
  });
