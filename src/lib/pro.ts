import type { AuthUser } from "./auth";

/**
 * The Pro launch switch, read at build time (VITE_PRO_ENABLED in
 * .env.production). Off, the site behaves exactly as it did before Pro: no
 * Upgrade button, checkout refused on the server, branding uploads "Coming
 * soon". On, the Upgrade button appears, checkout works, and custom
 * header/footer branding and the hidden InvoiceCraft label become Pro-only.
 *
 * Turn it on only after a CutLuy "Send test" webhook to production succeeds.
 */
export const PRO_ENABLED = import.meta.env.VITE_PRO_ENABLED === "true";

/**
 * Whether the yearly plan can be bought. While false, its Pricing toggle and
 * account-page button stay visible but disabled, Pricing opens on Monthly,
 * and the server refuses yearly checkouts.
 */
export const YEARLY_PLAN_ENABLED = false;

/** True while the account has paid Pro time left. */
export function isProActive(user: Pick<AuthUser, "proUntil"> | null | undefined): boolean {
  return !!user?.proUntil && Date.parse(user.proUntil) > Date.now();
}

/** "15 January 2027", in the visitor's locale. */
export function formatProUntil(proUntil: string): string {
  return new Date(proUntil).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}
