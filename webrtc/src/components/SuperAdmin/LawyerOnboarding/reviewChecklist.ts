// Works out the list of checks a Host sees beside a lawyer's application, and how many are still open.
// A wrong status here makes the review panel claim a check passed when it did not.
// This runs when the user opens an application to approve or reject it, and reports
// "checks still open" or a photo marked as missing.
import type { Theme } from "@mui/material/styles";

/** Same threshold face-api.js uses client-side in FaceMatch.ts/faceVerification.tsx. */
export const FACE_MATCH_THRESHOLD = 0.5;

export type CheckState = "ok" | "warn" | "idle";

/** Text colour per state. `warning.main` and `success.main` are too pale on the light card to
 * read at small sizes, so light mode takes the dark step. */
export function stateColor(t: Theme, state: CheckState): string {
  const dark = t.palette.mode === "dark";
  if (state === "ok") return dark ? t.palette.success.main : t.palette.success.dark;
  if (state === "warn") return dark ? t.palette.warning.main : t.palette.warning.dark;
  return t.palette.text.secondary;
}

export interface ReviewCheck {
  key: string;
  label: string;
  note: string;
  state: CheckState;
}

export interface ReviewChecklistInput {
  id_card_url: string | null;
  affidavit_url: string | null;
  selfie_url: string | null;
  profile_pic_url: string | null;
  face_match_distance: number | null;
  generic_verification_state?: string | null;
  generic_verification_matched?: boolean | null;
  generic_verification_confidence?: number | null;
}

export interface IbpOutcome {
  checked: boolean;
  valid?: boolean;
  error?: boolean;
}

const provided = (label: string, url: string | null, okNote = "Provided"): ReviewCheck => ({
  key: "",
  label,
  note: url ? okNote : "Not provided",
  state: url ? "ok" : "warn",
});

function faceCheck(distance: number | null): ReviewCheck {
  if (distance == null) {
    return { key: "face", label: "Face match", note: "Not yet compared", state: "idle" };
  }
  const passed = distance < FACE_MATCH_THRESHOLD;
  return { key: "face", label: "Face match", note: passed ? "Match" : "No match", state: passed ? "ok" : "warn" };
}

function webCheck(l: ReviewChecklistInput): ReviewCheck | null {
  const label = "Web verification";
  switch (l.generic_verification_state) {
    case "queued":
      return { key: "web", label, note: "Queued", state: "idle" };
    case "running":
      return { key: "web", label, note: "Running", state: "idle" };
    case "completed":
      return l.generic_verification_matched
        ? { key: "web", label, note: "Match found", state: "ok" }
        : { key: "web", label, note: "No high-confidence match", state: "warn" };
    // Not applicable (Philippines lawyers go through the IBP registry) or never queued: nothing to tick off.
    default:
      return null;
  }
}

function ibpCheck(ibp: IbpOutcome): ReviewCheck {
  const label = "IBP registry";
  if (!ibp.checked) return { key: "ibp", label, note: "Not checked", state: "idle" };
  if (ibp.error) return { key: "ibp", label, note: "Check failed", state: "warn" };
  return ibp.valid
    ? { key: "ibp", label, note: "Record found", state: "ok" }
    : { key: "ibp", label, note: "No valid record", state: "warn" };
}

/**
 * `ibp` is null when the page shows no IBP card (the application is not pending, or has no
 * submission), so that check is left out rather than shown as forever "not checked".
 */
export function buildReviewChecks(l: ReviewChecklistInput, ibp: IbpOutcome | null): ReviewCheck[] {
  const checks: ReviewCheck[] = [
    { ...provided("ID card photo", l.id_card_url), key: "id_card" },
    { ...provided("Affidavit", l.affidavit_url, "On file"), key: "affidavit" },
    { ...provided("Live-check photo", l.selfie_url), key: "selfie" },
    { ...provided("Profile photo", l.profile_pic_url), key: "profile" },
    faceCheck(l.face_match_distance),
  ];
  const web = webCheck(l);
  if (web) checks.push(web);
  if (ibp) checks.push(ibpCheck(ibp));
  return checks;
}

export function summarise(checks: ReviewCheck[]) {
  const clear = checks.filter((c) => c.state === "ok").length;
  return { clear, open: checks.length - clear, total: checks.length };
}
