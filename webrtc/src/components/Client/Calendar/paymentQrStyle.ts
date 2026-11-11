// Look shared by the on-chain and XBTPay payment screens: the QR's colours and the thick
// progress bars. If wrong, a wallet camera can't read the code, so the QR is never restyled.

// Progress bars in the on-chain views: thicker than MUI's 4 px default, with rounded ends.
// The QR keeps dark ink on white in both modes: many wallet cameras cannot read an inverted
// (light-on-dark) code. Light theme's text.primary and background.paper, fixed on purpose.
export const QR_INK = "#102D37";
export const QR_PAPER = "#FFFFFF";

export const THICK_BAR = { height: 10, borderRadius: 999, "& .MuiLinearProgress-bar": { borderRadius: 999 } } as const;
