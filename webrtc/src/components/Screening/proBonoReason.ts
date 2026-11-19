// Turns what a client types into the Pro Bono request form into the one note the lawyer reads, and
// says which answers are still missing or too short. A request with a blank or one-word answer
// reaches the lawyer with nothing to decide on, or the form refuses to send. This runs when the
// client fills in or sends the Pro Bono request, and when they report "it won't send" or "the
// lawyer said my request was unclear".

/**
 * Answers follow Annex B (the Qualified Beneficiary Declaration) so the lawyer reads the same
 * questions in the same order for a client abroad as for a client in the Philippines: §1 income,
 * §2 legal aid sought, §4 explanation, §5 supporting documents. §3 (the grounds) is left out
 * because its wording is Philippine law.
 */
export type ProBonoDraft = {
  sourcesOfIncome: string;
  familyIncome: string;
  legalAid: string;
  explanation: string;
  documents: string;
};

export type ProBonoField = "sourcesOfIncome" | "familyIncome" | "legalAid" | "explanation";

export const EMPTY_PRO_BONO_DRAFT: ProBonoDraft = {
  sourcesOfIncome: "",
  familyIncome: "",
  legalAid: "",
  explanation: "",
  documents: "",
};

export const REQUIRED_FIELDS: ProBonoField[] = ["sourcesOfIncome", "familyIncome", "legalAid", "explanation"];
export const REQUIRED_COUNT = REQUIRED_FIELDS.length;
export const ANSWER_MAX = 1000;
/** UI-only: the server accepts any non-blank reason, so this is stricter, never looser. */
export const ANSWER_MIN = 20;
export const NOT_GIVEN = "Not given";

const BLANK_MESSAGES: Record<ProBonoField, string> = {
  sourcesOfIncome: "Tell the lawyer where your income comes from, or put N/A.",
  familyIncome: "Give your combined monthly family income with the currency, or put N/A.",
  legalAid: "Tell the lawyer what legal help you need.",
  explanation: "Tell the lawyer why you can't pay, for example your income.",
};

const TOO_SHORT = "Please add a little more, one or two sentences is enough.";

/** The two narrative answers need a real sentence; the income boxes accept N/A, so only non-blank. */
const NARRATIVE: ProBonoField[] = ["legalAid", "explanation"];

export function proBonoErrors(d: ProBonoDraft): Partial<Record<ProBonoField, string>> {
  const errors: Partial<Record<ProBonoField, string>> = {};
  for (const field of REQUIRED_FIELDS) {
    const t = d[field].trim();
    if (!t) errors[field] = BLANK_MESSAGES[field];
    else if (NARRATIVE.includes(field) && t.length < ANSWER_MIN) errors[field] = TOO_SHORT;
  }
  return errors;
}

export function requiredDoneCount(d: ProBonoDraft): number {
  return REQUIRED_COUNT - Object.keys(proBonoErrors(d)).length;
}

/** One list for writing the note and reading it back, so the two cannot drift apart. */
export const REASON_LABELS: [keyof ProBonoDraft, string][] = [
  ["sourcesOfIncome", "Source/s of income"],
  ["familyIncome", "Combined monthly family income"],
  ["legalAid", "Legal aid sought"],
  ["explanation", "Explanation"],
  ["documents", "Supporting documents"],
];

/** Labelled so the lawyer queue, which shows the note on one line, still reads as separate answers. */
export function composeReason(d: ProBonoDraft): string {
  return REASON_LABELS.map(([key, label]) => [label, d[key].trim()] as const)
    .filter(([, text]) => text)
    .map(([label, text]) => `${label}: ${text}`)
    .join("\n");
}

/**
 * Reads a note written by `composeReason` back into answers, so "Ask another lawyer" can start
 * from what the client already wrote. A note from the old one-box form has no labels and gives
 * nothing back; the client then starts blank rather than getting their text in the wrong box.
 */
export function parseReason(reason: string): Partial<ProBonoDraft> {
  const out: Partial<ProBonoDraft> = {};
  let current: keyof ProBonoDraft | null = null;
  for (const line of reason.split("\n")) {
    const hit = REASON_LABELS.find(([, label]) => line.startsWith(`${label}: `));
    if (hit) {
      current = hit[0];
      out[current] = line.slice(hit[1].length + 2);
    } else if (current) {
      out[current] += `\n${line}`;
    }
  }
  for (const key of Object.keys(out) as (keyof ProBonoDraft)[]) out[key] = out[key]!.trim();
  return out;
}
