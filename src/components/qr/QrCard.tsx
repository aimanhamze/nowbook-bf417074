import { forwardRef, useMemo } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { E_LOGO_DATA_URL } from "./eLogoDataUrl";

export const QR_CARD_WIDTH = 1080;
export const QR_CARD_HEIGHT = 1350;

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
// line-height, so the sum does not depend on the device's fonts.
//
//   top padding + logo + [gap] + name + 36 + QR tile 624 (560 code + 2×32)
//   + 36 + caption 67 + [gap] + link 48 (34px; less for a long link)
//   + bottom padding 96
//
// The two [gap]s are flexible and equal (space-between).
//   Name on ONE line (87px tall at full size): top padding 64 and the logo
//     takes what is spare — 200px at full size, up to 220 for a name printed
//     a little smaller — leaving the two gaps 46px each, so the space above
//     the logo (64) and under it (46) stay close.
//   Name on TWO lines (129 at 56px): top padding 80, logo 160, gaps ≥ 36.
// Change one number here → redo the sum.
const CARD_HEIGHT_BUDGET = 1350;
const SIDE_PADDING = 80;
const BOTTOM_PADDING = 96;          // ≥ the side padding; never less
const TOP_PADDING_ONE_LINE = 64;
const TOP_PADDING_TWO_LINES = 80;
const LOGO_HEIGHT_MIN = 160;
const LOGO_HEIGHT_MAX = 220;
const FLEX_GAP_TARGET = 46;         // each flexible gap when the logo grows
const GROUP_GAP = 36;
const QR_SIZE = 560;
const QR_TILE_PADDING = 32;         // plus the code's own 2-module quiet zone
const CAPTION_SIZE = 48;
const TEXT_LINE_HEIGHT = 1.4;       // caption and link

// The link at the card's foot: 34px, or the largest size below that which
// keeps it on one line (a /provider/{uuid} link is ~70 characters).
const LINK_SIZE = 34;
const LINK_SIZE_MIN = 20;
const LINK_MAX_WIDTH = 900;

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

/** Width of `text` on one line, in the fonts this device will really use;
 *  null where there is no canvas (tests). */
function textWidth(text: string, weight: number, size: number): number | null {
  try {
    if (measureCtx === undefined) measureCtx = document.createElement("canvas").getContext("2d");
    if (!measureCtx) return null;
    measureCtx.font = `${weight} ${size}px ${CARD_FONT}`;
    return measureCtx.measureText(text).width;
  } catch {
    return null;
  }
}

function nameLayout(businessName: string): { size: number; oneLine: boolean } {
  const name = businessName.replace(/\s+/g, " ").trim();
  const width = textWidth(name, NAME_WEIGHT, NAME_SIZE);
  if (width === null) {
    return name.length > 20 ? { size: NAME_SIZE_TWO_LINES, oneLine: false } : { size: NAME_SIZE, oneLine: true };
  }
  if (width <= NAME_MAX_WIDTH) return { size: NAME_SIZE, oneLine: true };
  // A little too long: the largest size that still keeps it on one line
  // (3% spare, canvas and layout do not measure to the same pixel).
  const fitsOneLine = Math.floor((NAME_SIZE * NAME_MAX_WIDTH * 0.97) / width);
  if (fitsOneLine >= NAME_SIZE_TWO_LINES) return { size: fitsOneLine, oneLine: true };
  // Two lines. Lines break at words, so they never fill completely: aim for
  // 85% of the two lines' width.
  const fitsTwoLines = Math.floor((NAME_SIZE * 2 * NAME_MAX_WIDTH * 0.85) / width);
  return { size: Math.max(NAME_SIZE_MIN, Math.min(NAME_SIZE_TWO_LINES, fitsTwoLines)), oneLine: false };
}

function linkFontSize(url: string): number {
  const width = textWidth(url, 400, LINK_SIZE);
  if (width === null) return url.length > 60 ? 26 : LINK_SIZE;
  if (width <= LINK_MAX_WIDTH) return LINK_SIZE;
  const fits = Math.floor((LINK_SIZE * LINK_MAX_WIDTH * 0.97) / width);
  return Math.max(LINK_SIZE_MIN, Math.min(LINK_SIZE, fits));
}

/** Top padding and logo height for a name of this layout (see the budget). */
function headLayout(name: { size: number; oneLine: boolean }): { top: number; logo: number } {
  if (!name.oneLine) return { top: TOP_PADDING_TWO_LINES, logo: LOGO_HEIGHT_MIN };
  const fixed =
    TOP_PADDING_ONE_LINE + BOTTOM_PADDING +
    Math.ceil(name.size * NAME_LINE_HEIGHT) + GROUP_GAP +
    (QR_SIZE + 2 * QR_TILE_PADDING) + GROUP_GAP +
    Math.ceil(CAPTION_SIZE * TEXT_LINE_HEIGHT) +
    Math.ceil(LINK_SIZE * TEXT_LINE_HEIGHT);
  const spare = CARD_HEIGHT_BUDGET - fixed - 2 * FLEX_GAP_TARGET;
  return { top: TOP_PADDING_ONE_LINE, logo: Math.max(LOGO_HEIGHT_MIN, Math.min(LOGO_HEIGHT_MAX, spare)) };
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
    const name = useMemo(() => nameLayout(businessName), [businessName]);
    const head = headLayout(name);
    const linkSize = useMemo(() => linkFontSize(url), [url]);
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
          padding: `${head.top}px ${SIDE_PADDING}px ${BOTTOM_PADDING}px`,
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
          style={{ height: head.logo, width: "auto", display: "block" }}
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
              fontSize: name.size,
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

          <div style={{ fontSize: CAPTION_SIZE, lineHeight: TEXT_LINE_HEIGHT, fontWeight: 600, color: "#E76C29", textAlign: "center" }}>
            {caption}
          </div>
        </div>

        {/* URL — always LTR, at the foot of the card. The card's dark text
            colour (#102038, the business name's) at 72%: readable in print,
            still second to the orange caption above it. 34px, or smaller if
            that is what keeps a long link on one line (linkFontSize); anything
            longer still wraps inside the card rather than overflowing it. */}
        <div
          dir="ltr"
          style={{
            fontSize: linkSize,
            lineHeight: TEXT_LINE_HEIGHT,
            color: "rgba(16,32,56,0.72)",
            wordBreak: "break-all",
            textAlign: "center",
            maxWidth: LINK_MAX_WIDTH,
          }}
        >
          {url}
        </div>
      </div>
    );
  }
);

QrCard.displayName = "QrCard";
