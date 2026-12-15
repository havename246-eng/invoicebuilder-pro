import { useState } from "react";
import { Link, useRouteContext } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { UpgradeButton } from "@/components/site/UpgradeButton";
import { PRO_ENABLED, YEARLY_PLAN_ENABLED, isProActive } from "@/lib/pro";
import { cn } from "@/lib/utils";

const freeFeatures = [
  "Unlimited invoices, no account required",
  "USD, Riel, Yuan, Yen & Won formatting, auto-calculated totals & tax",
  "AI translation",
  "Payment QR code",
  "PDF/PNG export",
  "InvoiceCraft label shown in the invoice footer",
];

const proFeatures = [
  { title: "No InvoiceCraft label", desc: "clean, white-label invoices" },
  { title: "Custom header branding", desc: "your logo and business identity at the top" },
  { title: "Custom footer branding", desc: "your own tagline, message, or brand mark at the bottom" },
  { title: "Custom font", desc: "set your invoices in the typeface that matches your brand" },
  { title: "Multiple invoice themes", desc: "pick the design that fits your brand" },
];

export function PricingSection() {
  const { user } = useRouteContext({ from: "__root__" });
  const [billing, setBilling] = useState<"monthly" | "yearly">(
    YEARLY_PLAN_ENABLED ? "yearly" : "monthly",
  );
  const yearly = billing === "yearly";

  return (
    <section id="pricing" className="bg-background py-20 md:py-24" aria-label="Pricing">
      <div className="container mx-auto max-w-7xl px-4 sm:px-6">
        <div className="reveal-row mx-auto max-w-[600px] text-center">
          <p className="eyebrow">Pricing</p>
          <h2 className="mt-3 text-[32px] font-bold leading-tight text-foreground md:text-[40px]">
            Upgrade your plan
          </h2>
          <p className="mt-4 text-[15px] text-muted-foreground">
            Start free, forever. Go Pro when you want every invoice to carry your brand — and only
            your brand.
          </p>

          <div
            className="mt-8 inline-flex items-center gap-1 rounded-full bg-muted p-1 sm:gap-1.5 sm:p-1.5"
            role="group"
            aria-label="Billing period"
          >
            <button
              type="button"
              onClick={() => setBilling("monthly")}
              aria-pressed={!yearly}
              className={cn(
                "rounded-full px-5 py-2 text-sm font-medium transition-smooth",
                !yearly ? "bg-blue-900 text-white" : "text-muted-foreground hover:text-foreground",
              )}
            >
              Monthly
            </button>
            {/* Kept in view while the yearly plan can't be bought
                (YEARLY_PLAN_ENABLED in lib/pro.ts), just not selectable. */}
            <button
              type="button"
              onClick={() => setBilling("yearly")}
              aria-pressed={yearly}
              disabled={!YEARLY_PLAN_ENABLED}
              title={YEARLY_PLAN_ENABLED ? undefined : "Coming soon"}
              className={cn(
                "flex items-center gap-2 rounded-full px-5 py-2 text-sm font-medium transition-smooth",
                yearly ? "bg-blue-900 text-white" : "text-muted-foreground hover:text-foreground",
                "disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:text-muted-foreground",
              )}
            >
              Yearly
              <span className="rounded-full bg-accent-lime px-2 py-0.5 text-[10px] font-semibold text-blue-950">
                Save 35%
              </span>
            </button>
          </div>
        </div>

        <div className="reveal-group mx-auto mt-12 grid max-w-4xl items-stretch gap-6 md:mt-16 md:grid-cols-2">
          {/* Free */}
          <div className="reveal-item flex flex-col rounded-2xl bg-surface p-6 shadow-card sm:p-8">
            <h3 className="text-lg font-bold text-foreground">Free</h3>
            <p className="mt-1 text-sm text-muted-foreground">Everything you need to invoice today</p>

            <div className="mt-6">
              <div className="flex items-baseline gap-1.5">
                <span className="text-[40px] font-bold leading-none text-foreground">$0</span>
                <span className="text-sm text-muted-foreground">/ forever</span>
              </div>
              <p className="mt-2 text-[13px] text-muted-foreground">No account, no card, no catch</p>
            </div>

            <ul className="mt-8 flex flex-col gap-3.5 text-sm text-foreground">
              {freeFeatures.map((f) => (
                <li key={f} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-100">
                    <Check className="h-3 w-3 text-blue-900" aria-hidden="true" />
                  </span>
                  {f}
                </li>
              ))}
            </ul>

            <div className="mt-auto pt-8">
              <Button
                asChild
                size="lg"
                variant="outline"
                className="w-full rounded-full border-blue-900/25 text-blue-900 shadow-none hover:bg-blue-50 hover:text-blue-900"
              >
                <Link to="/builder">Start invoicing free</Link>
              </Button>
            </div>
          </div>

          {/* Pro */}
          <div className="reveal-item flex flex-col rounded-2xl bg-white p-6 shadow-card sm:p-8">
            <span className="mb-3 self-start whitespace-nowrap rounded-full bg-accent-lime px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-blue-950">
              Best value
            </span>

            <h3 className="text-lg font-bold text-foreground">Pro</h3>
            <p className="mt-1 text-sm text-muted-foreground">Make every invoice 100% yours</p>

            <div className="mt-6">
              <div className="flex items-baseline gap-1.5">
                <span className="text-[40px] font-bold leading-none text-foreground">
                  {yearly ? "$39" : "$4.99"}
                </span>
                <span className="text-sm text-muted-foreground">
                  {yearly ? "/ year" : "/ month"}
                </span>
              </div>
              {/* Monthly's nudge towards yearly only while yearly can be bought. */}
              {(yearly || YEARLY_PLAN_ENABLED) && (
                <p className="mt-2 text-[13px] text-muted-foreground">
                  {yearly ? "That's about $3.25/mo — save 35%" : "Or $39/yr and save 35%"}
                </p>
              )}
              {/* Price anchoring: frame the monthly cost as an everyday purchase
                  rather than a software subscription. Yearly works out to about
                  $3.25/mo, so it's "less than" rather than "about the same". */}
              <p className="mt-4 inline-block rounded-lg bg-blue-50 px-3 py-2 text-[13px] font-bold text-blue-900">
                {yearly
                  ? "Less than two iced lattes a month"
                  : "About the price of two iced lattes a month"}
              </p>
            </div>

            <p className="mt-8 text-sm font-semibold text-foreground">Everything in Free, plus:</p>
            <ul className="mt-3.5 flex flex-col gap-3.5 text-sm">
              {proFeatures.map((f) => (
                <li key={f.title} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-100">
                    <Check className="h-3 w-3 text-blue-900" aria-hidden="true" />
                  </span>
                  <span className="text-muted-foreground">
                    <strong className="font-semibold text-foreground">{f.title}</strong> — {f.desc}
                  </span>
                </li>
              ))}
            </ul>

            <div className="mt-auto pt-8">
              {PRO_ENABLED ? (
                <UpgradeButton
                  plan={billing}
                  className="w-full rounded-full bg-blue-900 text-white hover:bg-blue-900/90"
                >
                  {isProActive(user) ? "Extend Pro" : "Upgrade to Pro"}
                </UpgradeButton>
              ) : (
                <Button
                  asChild
                  size="lg"
                  className="w-full rounded-full bg-blue-900 text-white hover:bg-blue-900/90"
                >
                  {/* Before Pro launches (lib/pro.ts): upgrading starts with an
                      account, and someone signed in goes to their dashboard. */}
                  {user ? (
                    <Link to="/dashboard">Upgrade to Pro</Link>
                  ) : (
                    <Link to="/signup" search={{ redirect: "/dashboard" }}>
                      Upgrade to Pro
                    </Link>
                  )}
                </Button>
              )}
              <p className="mt-3 text-center text-xs text-muted-foreground">Cancel anytime.</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
