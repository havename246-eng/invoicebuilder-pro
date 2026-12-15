import { useEffect, useRef, useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import footerBanner from "@/assets/footer-invoice.svg";
import {
  calcTotals,
  formatMoney,
  invoiceFontFamily,
  paperPxHeight,
  paperPxWidth,
  STATUS_STYLES,
  t,
  resolveTheme,
  type InvoiceData,
} from "@/lib/invoice";

export function InvoicePreview({
  data,
  editing = false,
  hideBrandFooter = false,
}: {
  data: InvoiceData;
  /** The live builder preview: shows on-screen editing aids like the logo placeholder. */
  editing?: boolean;
  /** Pro: no "Powered by InvoiceCraft" strip when no custom footer replaces it. */
  hideBrandFooter?: boolean;
}) {
  const { subtotal, tax, total } = calcTotals(data.items, data.taxRate);
  const theme = resolveTheme(data);
  const lang = data.language;
  const status = STATUS_STYLES[data.status];
  const widthPx = paperPxWidth(data.paperSize);
  const minHeightPx = paperPxHeight(data.paperSize);
  // A5 is ~70% of A4's width; at A4's sizes its text and 160px QR crowd the
  // page and push it onto a second one. Shrink the body to 80% and tighten the
  // margin there.
  const compact = data.paperSize === "A5";
  const contentZoom = compact ? 0.8 : 1;
  const pad = compact ? 32 : 48;

  // Fit-to-container scaling so the true-size page is readable on every screen.
  // The first paint uses pure CSS, so the server-rendered page is already the
  // right size in browsers that support it — measuring only in JS left the page
  // at 100% until hydration, then shrank it. tan(atan2(a, b)) is a / b as a
  // plain number: the only way CSS can divide one length by another. 100cqw is
  // the wrapper's width (container-type).
  //
  // iOS Safari treats that expression as invalid and falls back to no scaling,
  // leaving the page at full paper size. So once mounted, the measured ratio
  // takes over everywhere; where the CSS worked it's the same number.
  const wrapRef = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<number | null>(null);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const available = el.clientWidth;
      if (available > 0) setMeasured(Math.min(1, available / widthPx));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [widthPx]);
  const scale = measured ?? `min(1, tan(atan2(100cqw, ${widthPx}px)))`;

  // The sheet is at least one page tall but grows with its content (long item
  // lists, a QR, a custom header/footer — A5 overflows easily). The scaled box
  // around it has to follow that real height or the overflow is clipped.
  // offsetHeight ignores the transform, so it's the unscaled height.
  const sheetRef = useRef<HTMLDivElement>(null);
  const [sheetH, setSheetH] = useState<number | null>(null);
  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const update = () => setSheetH(el.offsetHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Height/width of the uploaded custom footer, learned when it loads. Its
  // pinned height is reserved as bottom padding so content never runs under it;
  // until it loads, assume the recommended 6:1 banner.
  // Keyed by source so a stale ratio from a previous upload is never used.
  const [footerSize, setFooterSize] = useState<{ src: string; aspect: number } | null>(null);
  const footerAspect = footerSize && footerSize.src === data.customFooter ? footerSize.aspect : 1 / 6;
  const customFooterH = data.customFooter ? Math.round(widthPx * footerAspect) : 0;

  // Load the chosen Google Font on demand (advanced settings) and inject its <link> once.
  useEffect(() => {
    if (!data.invoiceFont) return;
    const id = `google-font-${data.invoiceFont.replace(/\s+/g, "-")}`;
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(data.invoiceFont)}:wght@400;500;600;700;800&display=swap`;
    document.head.appendChild(link);
  }, [data.invoiceFont]);

  return (
    <div ref={wrapRef} className="w-full overflow-hidden" style={{ containerType: "inline-size" }}>
      <div
        style={{
          width: `calc(${widthPx}px * ${scale})`,
          height: `calc(${Math.max(sheetH ?? 0, minHeightPx)}px * ${scale})`,
          marginInline: "auto",
        }}
      >
        <div
          ref={sheetRef}
          id="invoice-preview"
          className="font-invoice shadow-elegant"
          style={{
            width: `${widthPx}px`,
            minHeight: `${minHeightPx}px`,
            background: theme.bg,
            color: theme.text,
            // The brand strip fits inside the bottom padding; a custom footer
            // can be far taller, so reserve its height plus a gap.
            padding: customFooterH ? `${pad}px ${pad}px ${customFooterH + 32}px` : `${pad}px`,
            boxSizing: "border-box",
            transform: `scale(${scale})`,
            transformOrigin: "top left",
            fontFamily: invoiceFontFamily(lang, data.invoiceFont),
            position: "relative",
          }}
        >
        {/* Custom header banner */}
        {/* Full-bleed: the negative margins cancel the sheet's padding so the
            header runs edge to edge across the top of the paper. */}
        {data.customHeader && (
          <img
            src={data.customHeader}
            alt="Header"
            style={{
              display: "block",
              width: `calc(100% + ${pad * 2}px)`,
              maxWidth: "none",
              height: "auto",
              margin: `-${pad}px -${pad}px 32px`,
            }}
          />
        )}

        {/* Everything between header and footer. Zoomed on A5 so text, the
            logo and QR shrink together and keep A4's proportions; the
            full-bleed header and footer stay outside it. */}
        <div style={{ zoom: contentZoom }}>

        {/* Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "24px",
            paddingBottom: "20px",
            borderBottom: `1px solid ${theme.border}`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            {data.logo ? (
              <img src={data.logo} alt="Logo" style={{ height: "56px", width: "56px", borderRadius: "10px", objectFit: "cover" }} />
            ) : !editing ? (
              // Display-only previews (the homepage samples) get a monogram.
              <div
                style={{
                  height: "56px",
                  width: "56px",
                  borderRadius: "10px",
                  background: theme.accent,
                  color: theme.bg,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontWeight: 700,
                  fontSize: "20px",
                }}
              >
                {(data.senderName || "·").charAt(0)}
              </div>
            ) : (
              // In the builder: a placeholder showing where an uploaded logo
              // will sit. On screen only: export strips [data-export-hide], so
              // an invoice without a logo ships with just the company name.
              <div
                data-export-hide
                aria-hidden="true"
                style={{
                  height: "56px",
                  width: "56px",
                  borderRadius: "10px",
                  border: `1.5px dashed ${theme.muted}`,
                  color: theme.muted,
                  opacity: 0.7,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "3px",
                }}
              >
                <ImageIcon style={{ height: "18px", width: "18px" }} strokeWidth={1.75} />
                <span style={{ fontSize: "8px", fontWeight: 700, letterSpacing: "0.12em" }}>LOGO</span>
              </div>
            )}
            <div>
              <p style={{ fontWeight: 700, fontSize: "16px", margin: 0 }}>{data.senderName || "Your Company"}</p>
              {data.senderEmail && <p style={{ fontSize: "12px", color: theme.muted, margin: "2px 0 0" }}>{data.senderEmail}</p>}
              {data.senderAddress && <p style={{ fontSize: "12px", color: theme.muted, margin: "2px 0 0" }}>{data.senderAddress}</p>}
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <p style={{ fontSize: "28px", fontWeight: 800, letterSpacing: "-0.02em", color: theme.accent, margin: 0 }}>
              {t(lang, "invoice")}
            </p>
            <p style={{ fontSize: "12px", color: theme.muted, margin: "4px 0 0", fontFamily: "'JetBrains Mono', monospace" }}>
              {data.invoiceNumber}
            </p>
            <span
              style={{
                display: "inline-block",
                marginTop: "8px",
                padding: "4px 10px",
                borderRadius: "999px",
                background: status.bg,
                color: status.text,
                border: `1px solid ${status.ring}`,
                fontSize: "11px",
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.05em",
              }}
            >
              {t(lang, data.status)}
            </span>
          </div>
        </div>

        {/* Bill to */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "20px", padding: "24px 0" }}>
          <div style={{ flex: "2 1 200px" }}>
            <p style={{ fontSize: "10px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: theme.muted, margin: 0 }}>
              {t(lang, "billTo")}
            </p>
            <p style={{ marginTop: "8px", fontWeight: 600, fontSize: "14px" }}>{data.clientName || "—"}</p>
            {data.clientEmail && <p style={{ fontSize: "12px", color: theme.muted, margin: "2px 0 0" }}>{data.clientEmail}</p>}
            {data.clientAddress && <p style={{ fontSize: "12px", color: theme.muted, margin: "2px 0 0" }}>{data.clientAddress}</p>}
          </div>
          {data.issueDate && (
            <div style={{ flex: "1 1 120px" }}>
              <p style={{ fontSize: "10px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: theme.muted, margin: 0 }}>
                {t(lang, "issued")}
              </p>
              <p style={{ marginTop: "8px", fontSize: "13px", fontFamily: "'JetBrains Mono', monospace" }}>{data.issueDate}</p>
            </div>
          )}
          {data.dueDate && (
            <div style={{ flex: "1 1 120px" }}>
              <p style={{ fontSize: "10px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: theme.muted, margin: 0 }}>
                {t(lang, "due")}
              </p>
              <p style={{ marginTop: "8px", fontSize: "13px", fontFamily: "'JetBrains Mono', monospace" }}>{data.dueDate}</p>
            </div>
          )}
        </div>

        {/* Items */}
        <div style={{ borderRadius: "10px", overflow: "hidden", border: `1px solid ${theme.border}` }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
            <thead>
              <tr style={{ background: theme.tableHead, color: theme.muted, fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                <th style={{ padding: "10px 14px", textAlign: "left" }}>{t(lang, "description")}</th>
                <th style={{ padding: "10px 14px", textAlign: "right" }}>{t(lang, "qty")}</th>
                <th style={{ padding: "10px 14px", textAlign: "right" }}>{t(lang, "price")}</th>
                <th style={{ padding: "10px 14px", textAlign: "right" }}>{t(lang, "total")}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id} style={{ borderTop: `1px solid ${theme.border}` }}>
                  <td style={{ padding: "12px 14px" }}>{item.description || "—"}</td>
                  <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "'JetBrains Mono', monospace" }}>{item.quantity}</td>
                  <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "'JetBrains Mono', monospace" }}>
                    {formatMoney(item.price, data.currency)}
                  </td>
                  <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "'JetBrains Mono', monospace", fontWeight: 600 }}>
                    {formatMoney(item.quantity * item.price, data.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", marginTop: "20px" }}>
          <div>
            {data.freeDelivery && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "6px 12px",
                  borderRadius: "999px",
                  background: theme.accent,
                  color: theme.bg,
                  fontSize: "12px",
                  fontWeight: 600,
                }}
              >
                ✓ {t(lang, "freeDelivery")}
              </span>
            )}
          </div>
          <div style={{ width: "260px", fontSize: "13px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", color: theme.muted, padding: "4px 0" }}>
              <span>{t(lang, "subtotal")}</span>
              <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>{formatMoney(subtotal, data.currency)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", color: theme.muted, padding: "4px 0" }}>
              <span>{t(lang, "tax")} ({data.taxRate}%)</span>
              <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>{formatMoney(tax, data.currency)}</span>
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                borderTop: `1px solid ${theme.border}`,
                paddingTop: "10px",
                marginTop: "8px",
                fontSize: "16px",
                fontWeight: 700,
              }}
            >
              <span>{t(lang, "total")}</span>
              <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>{formatMoney(total, data.currency)}</span>
            </div>
          </div>
        </div>

        {/* Payment + notes */}
        {(data.bankName || data.bankAccount || data.qrCode || data.notes) && (
          <div
            style={{
              marginTop: "28px",
              paddingTop: "20px",
              borderTop: `1px solid ${theme.border}`,
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              gap: "24px",
            }}
          >
            <div style={{ flex: "1 1 240px" }}>
              {(data.bankName || data.bankAccount) && (
                <>
                  <p style={{ fontSize: "10px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: theme.muted, margin: 0 }}>
                    {t(lang, "payment")}
                  </p>
                  {data.bankName && <p style={{ marginTop: "6px", fontSize: "13px", fontWeight: 600 }}>{data.bankName}</p>}
                  {data.bankAccount && (
                    <p style={{ fontSize: "12px", color: theme.muted, fontFamily: "'JetBrains Mono', monospace", margin: "2px 0 0" }}>
                      {data.bankAccount}
                    </p>
                  )}
                </>
              )}
              {data.notes && (
                <>
                  <p style={{ marginTop: "16px", fontSize: "10px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: theme.muted }}>
                    {t(lang, "notes")}
                  </p>
                  <p style={{ marginTop: "6px", fontSize: "12px", color: theme.muted }}>{data.notes}</p>
                </>
              )}
            </div>
            {data.qrCode && (
              <div>
                <img
                  src={data.qrCode}
                  alt="Payment QR"
                  style={{ height: "160px", width: "160px", borderRadius: "8px", border: `1px solid ${theme.border}`, objectFit: "cover" }}
                />
              </div>
            )}
          </div>
        )}
        </div>

        {/* Footer strip, pinned full-bleed to the bottom edge of the sheet: the
            user's custom footer when they've uploaded one, which replaces the
            "Powered by InvoiceCraft" brand strip, otherwise that brand strip.
            The PDF export removes it from the capture and stamps it onto every
            page instead (see renderPDFBlob in lib/export.ts), keyed off this
            data attribute. Pro invoices with no custom footer have no strip. */}
        {(data.customFooter || !hideBrandFooter) && (
          <img
            src={data.customFooter ?? footerBanner}
            alt=""
            data-brand-footer=""
            onLoad={(e) => {
              if (!data.customFooter) return;
              const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
              if (w > 0) setFooterSize({ src: data.customFooter, aspect: h / w });
            }}
            style={{ position: "absolute", bottom: 0, left: 0, width: "100%", height: "auto", display: "block" }}
          />
        )}
        </div>
      </div>
    </div>
  );
}
