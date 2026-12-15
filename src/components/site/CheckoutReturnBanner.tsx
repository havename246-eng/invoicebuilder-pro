import { useEffect, useState } from "react";
import { Link, useRouteContext, useRouter } from "@tanstack/react-router";
import { BadgeCheck, Loader2, TriangleAlert } from "lucide-react";
import { proPaymentAppliedFn } from "@/lib/billing";
import { formatProUntil } from "@/lib/pro";

const POLL_MS = 3000;
const MAX_POLLS = 10;
const SUPPORT_EMAIL = "invoicecraftkh@gmail.com";

type Phase = "confirming" | "active" | "slow" | "failed";

/**
 * Shown on the page CutLuy redirects to after checkout, which appends
 * ?status=success|failed&payment_id=…&reference_id=… (set the success and
 * failure redirect URLs to /dashboard in CutLuy → Settings).
 *
 * The redirect proves nothing — anyone can type the URL — so this only
 * reports. Pro itself is granted by the webhook; on "success" this watches
 * for it to land, asking this site (not CutLuy) every few seconds.
 */
export function CheckoutReturnBanner() {
  const { user } = useRouteContext({ from: "__root__" });
  const router = useRouter();
  const [phase, setPhase] = useState<Phase | null>(null);
  const [paymentId, setPaymentId] = useState<string | null>(null);

  // Read the redirect's parameters once, then tidy them out of the address bar.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const status = q.get("status");
    if (status !== "success" && status !== "failed") return;
    setPaymentId(q.get("payment_id"));
    setPhase(status === "success" ? "confirming" : "failed");
    void router.navigate({ to: "/dashboard", replace: true });
  }, [router]);

  useEffect(() => {
    if (phase !== "confirming") return;
    if (!paymentId) {
      setPhase("slow");
      return;
    }
    let polls = 0;
    let stopped = false;
    const check = async () => {
      try {
        const { applied } = await proPaymentAppliedFn({ data: paymentId });
        if (stopped) return;
        if (applied) {
          setPhase("active");
          // Refresh the signed-in user, so Pro shows everywhere at once.
          void router.invalidate();
          return;
        }
      } catch {
        // A failed check is just another try.
      }
      if (stopped) return;
      if (++polls >= MAX_POLLS) setPhase("slow");
      else timer = setTimeout(check, POLL_MS);
    };
    let timer = setTimeout(check, 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [phase, paymentId, router]);

  if (!phase) return null;

  const box = "mb-8 flex items-start gap-3 rounded-2xl border p-4 text-sm sm:p-5";
  switch (phase) {
    case "confirming":
      return (
        <div role="status" className={`${box} border-blue-200 bg-blue-50 text-blue-950`}>
          <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <p>Payment received. Switching on Pro…</p>
        </div>
      );
    case "active":
      return (
        <div role="status" className={`${box} border-emerald-200 bg-emerald-50 text-emerald-950`}>
          <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            You're on Pro
            {user?.proUntil ? ` until ${formatProUntil(user.proUntil)}` : ""}. Your invoices no
            longer carry the InvoiceCraft label, and you can add your own header and footer in the{" "}
            <Link to="/builder" className="font-medium underline underline-offset-2">
              builder
            </Link>
            .
          </p>
        </div>
      );
    case "slow":
      return (
        <div role="status" className={`${box} border-amber-200 bg-amber-50 text-amber-950`}>
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            Your payment went through, but Pro isn't showing on your account yet. It usually appears
            within a minute, so refresh this page shortly. If it still hasn't after an hour, email{" "}
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="font-medium underline underline-offset-2"
            >
              {SUPPORT_EMAIL}
            </a>
            {paymentId ? ` with payment reference ${paymentId}` : ""}.
          </p>
        </div>
      );
    case "failed":
      return (
        <div role="status" className={`${box} border-amber-200 bg-amber-50 text-amber-950`}>
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            The payment didn't go through, so Pro wasn't added. You can try again from your{" "}
            <Link to="/account" className="font-medium underline underline-offset-2">
              account page
            </Link>
            .
          </p>
        </div>
      );
  }
}
