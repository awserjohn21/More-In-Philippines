/** Returns Bootstrap variant and human-readable message for an AI classification result. */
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
      ? { variant: "danger", message: `✗ Likely NOT a Certificate of Indigency${pct}` }
      : { variant: "warning", message: `~ Uncertain — manual review required${pct}` };
  }

  return { variant: "secondary", message: `${label}${pct}` };
}

/** Compact version for the client-side submission list. */
export function getAiDisplayCompact(
  label: string | null | undefined,
  confidence: number | null | undefined,
): { variant: string; message: string } {
  if (!label) return { variant: "secondary", message: "No result" };

  const pct = confidence != null ? ` (${(confidence * 100).toFixed(0)}%)` : "";
  const highConfidence = confidence != null && confidence >= 0.8;

  if (label === "certificate_of_indigency") {
    return highConfidence
      ? { variant: "success", message: `✓ Verified${pct}` }
      : { variant: "warning", message: `~ Possibly valid${pct}` };
  }

  if (label === "not_certificate_of_indigency") {
    return highConfidence
      ? { variant: "danger", message: `✗ Not verified${pct}` }
      : { variant: "warning", message: `~ Uncertain${pct}` };
  }

  return { variant: "secondary", message: `${label}${pct}` };
}
