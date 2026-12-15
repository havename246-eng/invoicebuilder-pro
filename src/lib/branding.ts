import { useEffect, useState } from "react";
import { useRouteContext } from "@tanstack/react-router";
import type { AuthUser } from "./auth";
import { PRO_ENABLED, isProActive } from "./pro";

/**
 * Who gets custom header/footer branding and an invoice without the
 * "Powered by InvoiceCraft" strip. Pro-only once PRO_ENABLED is on; until
 * then, exactly the pre-Pro behaviour.
 *
 * Enforced in the browser, since the builder works without an account and
 * renders invoices client-side. That keeps honest users honest; it isn't DRM.
 */
export type BrandingAccess = {
  /** How the header and footer upload fields appear in the form. */
  uploads: "coming-soon" | "pro-only" | "available";
  /** Stored header/footer images appear on the invoice and in exports. */
  showCustomImages: boolean;
  /** Leave the InvoiceCraft strip off when no custom footer replaces it. */
  hideBrandLabel: boolean;
};

export function brandingAccess(user: AuthUser | null, testFlag: boolean): BrandingAccess {
  if (!PRO_ENABLED) {
    return {
      uploads: testFlag ? "available" : "coming-soon",
      showCustomImages: true,
      hideBrandLabel: false,
    };
  }
  // In local dev, the test switch below stands in for a paid account.
  const pro = isProActive(user) || (import.meta.env.DEV && testFlag);
  return pro
    ? { uploads: "available", showCustomImages: true, hideBrandLabel: true }
    : { uploads: "pro-only", showCustomImages: false, hideBrandLabel: false };
}

export function useBrandingAccess(): BrandingAccess {
  const { user } = useRouteContext({ from: "__root__" });
  return brandingAccess(user, useBrandingTestFlag());
}

const BRANDING_TEST_KEY = "invoicecraft:test-branding";

/**
 * Paper colour and custom header/footer uploads are "Coming soon" before Pro
 * launches, local dev included. Unlock them for testing by visiting
 * /builder?test=branding once (remembered in this browser; ?test=off clears
 * it). Once Pro has launched it still unlocks paper colour everywhere, but
 * header/footer only in local dev, where it stands in for a Pro account.
 */
export function useBrandingTestFlag() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    try {
      const flag = new URLSearchParams(window.location.search).get("test");
      if (flag === "branding") localStorage.setItem(BRANDING_TEST_KEY, "1");
      if (flag === "off") localStorage.removeItem(BRANDING_TEST_KEY);
      if (localStorage.getItem(BRANDING_TEST_KEY) === "1") setEnabled(true);
      else if (flag === "off") setEnabled(false);
    } catch {
      /* storage blocked: stay "Coming soon" */
    }
  }, []);
  return enabled;
}
