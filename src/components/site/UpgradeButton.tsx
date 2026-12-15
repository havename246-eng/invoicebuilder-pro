import { useEffect, useState, type ReactNode } from "react";
import { Link, useRouteContext } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { startProCheckoutFn, type ProPlan } from "@/lib/billing";

/**
 * Starts a Pro checkout and sends the browser to CutLuy's hosted payment page.
 * Render it only when PRO_ENABLED is on.
 *
 * Disabled from the click until the page has left, so a double-click can't
 * start two payments (each one counts against the CutLuy quota). Signed-out
 * visitors are sent to sign up first, then to their account page to finish.
 * `disabled` shows the button for a plan that can't be bought yet.
 */
export function UpgradeButton({
  plan,
  className,
  disabled = false,
  children,
}: {
  plan: ProPlan;
  className?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const { user } = useRouteContext({ from: "__root__" });
  const [pending, setPending] = useState(false);

  // Coming back with the browser's Back button can restore this page from
  // the back-forward cache with the button still disabled.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => e.persisted && setPending(false);
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  if (disabled) {
    return (
      <Button type="button" size="lg" disabled className={className}>
        {children}
      </Button>
    );
  }

  if (!user) {
    return (
      <Button asChild size="lg" className={className}>
        <Link to="/signup" search={{ redirect: "/account" }}>
          {children}
        </Link>
      </Button>
    );
  }

  async function start() {
    if (pending) return;
    setPending(true);
    try {
      const res = await startProCheckoutFn({ data: plan });
      if (res.ok) {
        // Stays disabled: the page is on its way to CutLuy.
        window.location.assign(res.checkoutUrl);
        return;
      }
      toast.error(res.error);
    } catch {
      toast.error("Couldn't start checkout. Please try again.");
    }
    setPending(false);
  }

  return (
    <Button
      type="button"
      size="lg"
      onClick={start}
      disabled={pending}
      aria-busy={pending}
      className={className}
    >
      {pending ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Opening checkout…
        </>
      ) : (
        children
      )}
    </Button>
  );
}
