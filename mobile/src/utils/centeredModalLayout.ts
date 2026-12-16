const OVERLAY_VERTICAL_PADDING = 16;
const VIEWPORT_HEIGHT_RATIO = 0.8;

export interface CenteredModalLayoutInput {
  windowHeight: number;
  insetTop: number;
  insetBottom: number;
}

export interface CenteredModalLayout {
  usableHeight: number;
  maxHeight: number;
  marginTop: number;
  marginBottom: number;
}

/**
 * Computes symmetric vertical sizing for centered modals within the
 * safe-area viewport (respecting status bar and Android gesture / 3-button nav bar),
 * capping height at 80% of usable viewport height.
 */
export function getCenteredModalLayout({
  windowHeight,
  insetTop,
  insetBottom,
}: CenteredModalLayoutInput): CenteredModalLayout {
  const safeTop = Math.max(0, insetTop);
  const safeBottom = Math.max(0, insetBottom);
  const safeWindowHeight = Math.max(0, windowHeight);

  // MobileModal's centerOverlay applies `padding: 16` around centerContent.
  // Adding extra outer margins only when an inset exceeds 16 keeps the card
  // centered inside the safe viewport without stealing backdrop taps.
  const marginTop = Math.max(0, safeTop - OVERLAY_VERTICAL_PADDING);
  const marginBottom = Math.max(0, safeBottom - OVERLAY_VERTICAL_PADDING);
  const effectiveTop = Math.max(OVERLAY_VERTICAL_PADDING, safeTop);
  const effectiveBottom = Math.max(OVERLAY_VERTICAL_PADDING, safeBottom);

  const usableHeight = Math.max(0, safeWindowHeight - safeTop - safeBottom);
  const availableHeight = Math.max(0, safeWindowHeight - effectiveTop - effectiveBottom);
  const maxHeight = Math.min(
    availableHeight,
    Math.round(usableHeight * VIEWPORT_HEIGHT_RATIO),
  );

  return {
    usableHeight,
    maxHeight,
    marginTop,
    marginBottom,
  };
}
