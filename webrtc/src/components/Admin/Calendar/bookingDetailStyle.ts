// How a lawyer's booking page words a payment and draws its cards.
//
// This runs when a lawyer opens a booking. A payment called "Paid" when the client only said they
// paid, or a card with a border inside the phone app's sheet, means one of these got the wrong input.

import { alpha, type Theme } from "@mui/material";

/** What a booking's payment is called to the lawyer; the raw tier names mean nothing to them. */
export function paymentLabel(tier: string | null, hasProof: boolean): string {
  if (tier === "pro_bono") return "Pro bono";
  if (tier === "lud16_manual_confirm" || hasProof) return "Self-reported payment";
  return "Paid";
}

/** The card surface: bordered on the website, a plain tint inside the phone app's sheet. */
export const cardSx = (embedded: boolean) =>
  ({
    borderRadius: "12px",
    overflow: "hidden",
    ...(embedded
      ? { bgcolor: (t: Theme) => alpha(t.palette.text.primary, 0.06) }
      : { bgcolor: "brand.card", border: 1, borderColor: "divider" }),
  }) as const;
