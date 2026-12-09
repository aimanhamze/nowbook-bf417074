import { forwardRef, useMemo } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { E_LOGO_DATA_URL } from "./eLogoDataUrl";

export const QR_CARD_WIDTH = 1080;
export const QR_CARD_HEIGHT = 1350;

// Links longer than this are printed smaller (see the URL at the card's foot).
const LONG_URL_CHARS = 60;

// System font stack with explicit Hebrew/Arabic fallbacks. We deliberately do
// NOT use the app's web font here: html-to-image rasterizes the card inside an
// isolated SVG that can't reliably reach page web fonts, but system fonts
// (Segoe UI / San Francisco / Noto) cover he/ar/en and export deterministically.
// Proven via scripts/qr-card-export-proof — RTL text renders correctly in the PNG.
const CARD_FONT =
  '-apple-system, "Segoe UI", system-ui, "Noto Sans Hebrew", "Noto Sans Arabic", "Helvetica Neue", Arial, sans-serif';

// ── Vertical budget ─────────────────────────────────────────────────────────
// The card is a fixed 1080×1350 box and clips what does not fit, so the
// pieces must add up to less than 1350. Every text line has an explicit
// line-height, so the sum does not depend on the device's fonts:
//   padding 96 + logo 160 + name 87 (one line; two lines at 56px = 129)
//   + gap 36 + QR tile 624 (560 code + 2×32) + gap 36 + caption 67
//   + link 39 + padding 96  = 1241 (1283 with a two-line name)
// What is left over is shared by the two flexible gaps (logo↔name group,
// caption↔link). Change one number here → redo the sum.
const PADDING = "96px 80px 96px";   // bottom ≥ the 80px side padding
const LOGO_HEIGHT = 160;
const GROUP_GAP = 36;
const QR_SIZE = 560;
const QR_TILE_PADDING = 32;         // plus the code's own 2-module quiet zone
const TEXT_LINE_HEIGHT = 1.4;       // caption and link

// Business name: 76px when it fits on one line; a little smaller (down to
// 56px) if that is what keeps it on one line; otherwise 56px or less, chosen
// so it takes two lines (never below 40px, where a very long name may take a
// third — still inside the budget).
const NAME_SIZE = 76;
const NAME_SIZE_TWO_LINES = 56;
const NAME_SIZE_MIN = 40;
const NAME_MAX_WIDTH = 880;
const NAME_LINE_HEIGHT = 1.15;
const NAME_WEIGHT = 800;

let measureCtx: CanvasRenderingContext2D | null | undefined;

/** Width of the name on one line at NAME_SIZE, in the fonts this device will
 *  really use; null where there is no canvas (tests). */
function nameWidth(name: string): number | null {
  try {
    if (measureCtx === undefined) measureCtx = document.createElement("canvas").getContext("2d");
    if (!measureCtx) return null;
    measureCtx.font = `${NAME_WEIGHT} ${NAME_SIZE}px ${CARD_FONT}`;
    return measureCtx.measureText(name).width;
  } catch {
    return null;
  }
}

function nameFontSize(businessName: string): number {
  const name = businessName.replace(/\s+/g, " ").trim();
  const width = nameWidth(name);
  if (width === null) return name.length > 20 ? NAME_SIZE_TWO_LINES : NAME_SIZE;
  if (width <= NAME_MAX_WIDTH) return NAME_SIZE;
  // A little too long: the largest size that still keeps it on one line
  // (3% spare, canvas and layout do not measure to the same pixel).
  const fitsOneLine = Math.floor((NAME_SIZE * NAME_MAX_WIDTH * 0.97) / width);
  if (fitsOneLine >= NAME_SIZE_TWO_LINES) return fitsOneLine;
  // Two lines. Lines break at words, so they never fill completely: aim for
  // 85% of the two lines' width.
  const fitsTwoLines = Math.floor((NAME_SIZE * 2 * NAME_MAX_WIDTH * 0.85) / width);
  return Math.max(NAME_SIZE_MIN, Math.min(NAME_SIZE_TWO_LINES, fitsTwoLines));
}

interface QrCardProps {
  /** The provider's public link (lib/providerPublicUrl): encoded by the QR
   *  and printed, left-to-right, at the foot of the card. */
  url: string;
  businessName: string;
  caption: string;
  /** Text direction for the card content (rtl for he/ar, ltr for en). */
  dir: "rtl" | "ltr";
}

// Fixed-layout, print-ready branded QR card (1080×1350). Rendered once and used
// both as the on-screen preview (CSS-scaled by the parent) and as the capture
// target for the PNG export — html-to-image reads its real 1080×1350 box.
export const QrCard = forwardRef<HTMLDivElement, QrCardProps>(
  ({ url, businessName, caption, dir }, ref) => {
    const nameSize = useMemo(() => nameFontSize(businessName), [businessName]);
    return (
      <div
        ref={ref}
        dir={dir}
        style={{
          width: QR_CARD_WIDTH,
          height: QR_CARD_HEIGHT,
          fontFamily: CARD_FONT,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "space-between",
          padding: PADDING,
          boxSizing: "border-box",
          overflow: "hidden",
          // Warm/orange identity — radial glows + linear base, no blur filter
          // (blur is unreliable in html-to-image; layered gradients are not).
          background:
            "radial-gradient(circle at 16% 12%, rgba(255,207,158,0.55), transparent 46%)," +
            "radial-gradient(circle at 86% 88%, rgba(231,108,41,0.20), transparent 52%)," +
            "linear-gradient(160deg, #FFE7CE 0%, #FFF2E4 46%, #FEFEFE 100%)",
        }}
      >
        {/* Brand logo. Inlined as a base64 data-URI (see eLogoDataUrl.ts) so
            html-to-image renders it in the exported PNG — it can't reliably
            fetch external asset URLs. No blur/filter, so it exports crisply. */}
        <img
          src={E_LOGO_DATA_URL}
          alt="Ehjezly"
          style={{ height: LOGO_HEIGHT, width: "auto", display: "block" }}
        />

        {/* Business name + QR + caption, vertically centered group. */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: GROUP_GAP,
          }}
        >
          <div
            style={{
              fontSize: nameSize,
              lineHeight: NAME_LINE_HEIGHT,
              fontWeight: NAME_WEIGHT,
              color: "#102038",
              textAlign: "center",
              maxWidth: NAME_MAX_WIDTH,
              wordBreak: "break-word",
            }}
          >
            {businessName}
          </div>

          {/* QR always on a clean white area with a generous quiet zone so it
              scans reliably regardless of the card background. */}
          <div
            style={{
              background: "#ffffff",
              padding: QR_TILE_PADDING,
              borderRadius: 40,
              boxShadow: "0 40px 80px -24px rgba(231,108,41,0.40)",
            }}
          >
            <QRCodeCanvas value={url} size={QR_SIZE} level="M" marginSize={2} />
          </div>

          <div style={{ fontSize: 48, lineHeight: TEXT_LINE_HEIGHT, fontWeight: 600, color: "#E76C29", textAlign: "center" }}>
            {caption}
          </div>
        </div>

        {/* URL — always LTR, muted, at the foot of the card. Measured in the
            card's 900px line: a short link (the longest slug is 47 characters
            with the host) takes one line at 28px. A /provider/{uuid} link is
            ~70 characters and at 28px left its last 2–3 characters alone on a
            second line; at 24px it fits on one. Anything longer still wraps
            inside the card (break-all) rather than overflowing it. */}
        <div
          dir="ltr"
          style={{
            fontSize: url.length > LONG_URL_CHARS ? 24 : 28,
            lineHeight: TEXT_LINE_HEIGHT,
            color: "rgba(16,32,56,0.45)",
            wordBreak: "break-all",
            textAlign: "center",
            maxWidth: 900,
          }}
        >
          {url}
        </div>
      </div>
    );
  }
);

QrCard.displayName = "QrCard";
