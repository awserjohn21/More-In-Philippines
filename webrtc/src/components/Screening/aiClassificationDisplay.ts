/**
 * Presentation for the screening classifier's result.
 *
 * The model answers exactly one question — "is this image a Certificate of Indigency?" — and
 * it answers it from the image alone. It does not read the pro-bono form, and it has no view
 * on whether the applicant qualifies. Eligibility rests on the four statutory grounds in §3 of
 * the ULAS Annex "B" declaration; a Certificate of Indigency is not one of them, and §5 lists
 * supporting documents only "if any". A submission can therefore be perfectly eligible while
 * the classifier says the attached image is not a certificate — `db/dump.sql`'s only seeded
 * row with a completed classification is exactly that case, approved at 0.95 confidence
 * against `not_certificate_of_indigency`.
 *
 * So every string here describes the document, never the applicant and never the decision.
 * "Verified" / "Not verified" used to sit in the compact labels, and a confident negative
 * rendered a red ✗ next to the Reject button — copy and colour that both argued for a
 * rejection the model is in no position to recommend. A mismatch is amber, meaning "look at
 * this yourself", which is the most the classifier can honestly ask for.
 */

/** Bootstrap variant + human-readable message for a classification result. */
export function getAiDisplay(
  label: string | null | undefined,
  confidence: number | null | undefined,
): { variant: string; message: string } {
  if (!label) return { variant: "secondary", message: "No result" };

  const pct = confidence != null ? ` (${(confidence * 100).toFixed(0)}% confidence)` : "";
  const highConfidence = confidence != null && confidence >= 0.8;

  if (label === "certificate_of_indigency") {
    return highConfidence
      ? { variant: "success", message: `✓ Likely a Certificate of Indigency${pct}` }
      : { variant: "warning", message: `~ Possibly a Certificate of Indigency — review carefully${pct}` };
  }

  if (label === "not_certificate_of_indigency") {
    return highConfidence
      ? { variant: "warning", message: `✗ Likely NOT a Certificate of Indigency${pct}` }
      : { variant: "warning", message: `~ Uncertain — manual review required${pct}` };
  }

  return { variant: "secondary", message: `${label}${pct}` };
}

/** Compact version for the client-side submission list and the review grid's column. */
export function getAiDisplayCompact(
  label: string | null | undefined,
  confidence: number | null | undefined,
): { variant: string; message: string } {
  if (!label) return { variant: "secondary", message: "No result" };

  const pct = confidence != null ? ` (${(confidence * 100).toFixed(0)}%)` : "";
  const highConfidence = confidence != null && confidence >= 0.8;

  if (label === "certificate_of_indigency") {
    return highConfidence
      ? { variant: "success", message: `✓ Certificate of Indigency${pct}` }
      : { variant: "warning", message: `~ Possibly a certificate${pct}` };
  }

  if (label === "not_certificate_of_indigency") {
    return highConfidence
      ? { variant: "warning", message: `✗ Not a Certificate of Indigency${pct}` }
      : { variant: "warning", message: `~ Uncertain${pct}` };
  }

  return { variant: "secondary", message: `${label}${pct}` };
}
