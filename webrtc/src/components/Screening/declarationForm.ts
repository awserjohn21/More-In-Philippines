/**
 * Qualified Beneficiary Declaration — Annex "B" of the ULAS Rules Manual, as in-app state.
 *
 * This module owns the *shape* of `screening_submissions.form_data`. Three rules come from
 * the reviewer side (`submittedForm.ts`), which is finished and must not change:
 *
 * 1. **Keys are the reviewer's visible labels.** `humanizeFieldName` turns
 *    `combined_monthly_family_income` into "Combined monthly family income", and preserves
 *    all-caps runs — which is why the PHP threshold key spells `PHP` and not `php`, or the
 *    reviewer would read "Php 300000".
 * 2. **§3 grounds are booleans in a nested object, never an array of ticked strings.**
 *    `formatScalar` renders booleans "Yes"/"No" precisely so a *declined* ground stays
 *    distinguishable from an *unanswered* one. An array of the ticked boxes discards every
 *    unticked one, and on a statutory declaration "I did not claim this ground" is a fact.
 *    Nesting also makes §3 render as a labelled group, which is how it reads on paper.
 * 3. **Key order is preserved when rendering**, so these are emitted in the order the paper
 *    form asks them: venue and declarant, then §1 through §5.
 *
 * The backend never deserialises this (migration 059) — there is no matching Rust struct, and
 * adding one would put every field revision through a backend change for no gain.
 */

/** §3, verbatim in substance from the form. Order matches the four printed checkboxes. */
export interface DeclarationGrounds {
  no_sufficient_money_or_property: boolean;
  income_within_double_minimum_wage: boolean;
  no_real_property_over_PHP_300000: boolean;
  cannot_afford_legal_services_sought: boolean;
}

/** What the form collects. Mirrors the paper field-for-field; §6/§7 are not here yet. */
export interface DeclarationDraft {
  city: string;
  full_name: string;
  residence: string;
  contact_number: string;
  sources_of_income: string;
  employer_name: string;
  position_in_employment: string;
  combined_monthly_family_income: string;
  legal_aid_services_sought: string;
  grounds: DeclarationGrounds;
  explanation_of_applicable_ground: string;
  supporting_documents: string[];
}

export const EMPTY_DECLARATION: DeclarationDraft = {
  city: "",
  full_name: "",
  residence: "",
  contact_number: "",
  sources_of_income: "",
  employer_name: "",
  position_in_employment: "",
  combined_monthly_family_income: "",
  legal_aid_services_sought: "",
  grounds: {
    no_sufficient_money_or_property: false,
    income_within_double_minimum_wage: false,
    no_real_property_over_PHP_300000: false,
    cannot_afford_legal_services_sought: false,
  },
  explanation_of_applicable_ground: "",
  supporting_documents: [],
};

/** The printed wording for each §3 ground, English then Tagalog, as the form presents them. */
export const GROUND_LABELS: {
  key: keyof DeclarationGrounds;
  en: string;
  tl: string;
  /** A plain line above the exact wording; the client still declares the wording itself. */
  summary: { en: string; tl: string };
}[] = [
  {
    key: "no_sufficient_money_or_property",
    summary: { en: "Not enough for basic needs", tl: "Kulang para sa pangunahing pangangailangan" },
    en: "I have no money or property sufficient and available for food, shelter, and basic necessities for myself and my family.",
    tl: "Wala akong sapat na pera o ari-arian para sa pangangailangan ko at ng aking pamilya.",
  },
  {
    key: "income_within_double_minimum_wage",
    summary: {
      en: "Family income under double the minimum wage",
      tl: "Kita ng pamilya ay hindi lalampas sa doble ng minimum wage",
    },
    en: "My gross monthly income, together with that of my immediate family, does not exceed double the monthly minimum wage in the place where I reside.",
    tl: "Ang aking buwanang kita, kasama ng kita ng aking pamilya, ay di hihigit sa doble ng buwanang minimum wage sa lugar kung saan ako nakatira.",
  },
  {
    key: "no_real_property_over_PHP_300000",
    summary: { en: "No property worth over ₱300,000", tl: "Walang ari-arian na higit sa ₱300,000" },
    en: "I do not own real property with a fair market value of more than PHP 300,000.00 as stated in its current tax declaration.",
    tl: "Wala akong ari-arian na may fair market value na hihigit sa PHP 300,000.00 batay sa pinakahuling tax declaration nito.",
  },
  {
    key: "cannot_afford_legal_services_sought",
    summary: { en: "Can't afford a lawyer for this case", tl: "Hindi kayang magbayad ng abogado para rito" },
    en: "I have no sufficient means to afford the adequate legal services sought above.",
    tl: "Wala akong pantustos sa karampatang tulong legal na nais kong matanggap.",
  },
];

/**
 * Fields the declaration cannot stand without, and why each one.
 *
 * Drawn from the instrument, not chosen for convenience. §1 instructs "put N/A if not
 * applicable", so a blank there is an unanswered question rather than a negative answer — but
 * two of its rows say "if any" on the paper (employer, position) and §5 says "if any" too, so
 * those stay genuinely optional. §4 is required because it exists solely to support §3: a
 * ground claimed with no explanation gives the reviewer nothing to assess.
 */
export const REQUIRED_FIELDS: { key: keyof DeclarationDraft; label: string }[] = [
  { key: "city", label: "City" },
  { key: "full_name", label: "Full name" },
  { key: "residence", label: "Residence" },
  { key: "contact_number", label: "Contact no." },
  { key: "sources_of_income", label: "Source/s of income" },
  { key: "combined_monthly_family_income", label: "Combined monthly family income" },
  { key: "legal_aid_services_sought", label: "Legal aid sought" },
  { key: "explanation_of_applicable_ground", label: "Explanation of the applicable ground" },
];

/** Keys of every required field left blank. Empty means the declaration is complete. */
export function missingRequiredFields(draft: DeclarationDraft): (keyof DeclarationDraft)[] {
  return REQUIRED_FIELDS
    .filter(({ key }) => !String(draft[key] ?? "").trim())
    .map(({ key }) => key);
}

/** True once at least one §3 ground is claimed — the declaration has no meaning without one. */
export function hasClaimedGround(draft: DeclarationDraft): boolean {
  return Object.values(draft.grounds).some(Boolean);
}

/**
 * Turns the draft into the blob stored in `form_data`.
 *
 * Text fields are trimmed, and blank supporting-document rows are dropped so an untouched
 * row does not reach the reviewer as an empty bullet. Everything else is passed through as
 * typed — notably the grounds stay `false` rather than being stripped, since that `false` is
 * the answer, not the absence of one.
 */
export function buildFormData(
  draft: DeclarationDraft,
  /**
   * Storage key of the signed, printed declaration, when one was uploaded.
   *
   * Lives inside the blob rather than in a column of its own. Migration 059 added no second
   * document column on the grounds that the upload was singular and none should be invented
   * ahead of a need — and it is explicit that anything later needing an index or constraint
   * can be promoted to a real column then. This needs neither, so it stays here and costs no
   * migration or cross-branch number claim.
   */
  signedDeclarationKey?: string,
): Record<string, unknown> {
  return {
    city: draft.city.trim(),
    full_name: draft.full_name.trim(),
    residence: draft.residence.trim(),
    contact_number: draft.contact_number.trim(),
    sources_of_income: draft.sources_of_income.trim(),
    employer_name: draft.employer_name.trim(),
    position_in_employment: draft.position_in_employment.trim(),
    combined_monthly_family_income: formatIncome(draft.combined_monthly_family_income),
    legal_aid_services_sought: draft.legal_aid_services_sought.trim(),
    grounds: { ...draft.grounds },
    explanation_of_applicable_ground: draft.explanation_of_applicable_ground.trim(),
    supporting_documents: draft.supporting_documents
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
    // Last, so it reads as an attachment to the declaration rather than one of its answers.
    // Omitted entirely when absent: the reviewer's renderer shows a present-but-empty field
    // as "not answered", which would misreport "no signed copy yet" as an unanswered question.
    ...(signedDeclarationKey ? { signed_declaration_key: signedDeclarationKey } : {}),
  };
}

/**
 * What each field is called on screen. The Tagalog is the paper form's own wording; the English
 * is plainer than the paper's where the paper's reads like a statute.
 */
export const FIELD_LABELS: Record<
  Exclude<keyof DeclarationDraft, "grounds" | "supporting_documents">,
  { en: string; tl: string; missing: string }
> = {
  full_name: { en: "Full name", tl: "Pangalan", missing: "Enter your full name." },
  city: { en: "City", tl: "Lungsod", missing: "Enter the city where you sign this." },
  residence: { en: "Home address", tl: "Tirahan", missing: "Enter your home address." },
  contact_number: { en: "Contact number", tl: "Telepono", missing: "Enter a number the lawyer can call." },
  sources_of_income: {
    en: "How do you earn money?",
    tl: "Kabuhayan / Trabaho",
    missing: 'Say how you earn money, or write "None".',
  },
  employer_name: {
    en: "Employer's name",
    tl: "Pangalan ng employer",
    missing: "Enter your employer's name, or choose No above.",
  },
  position_in_employment: { en: "Your position", tl: "Posisyon sa trabaho", missing: "" },
  combined_monthly_family_income: {
    en: "Monthly family income",
    tl: "Buwanang kita ng pamilya",
    missing: "Enter your family's monthly income in pesos.",
  },
  legal_aid_services_sought: {
    en: "What legal help do you need?",
    tl: "Tulong legal na hinihiling",
    missing: "Tell the lawyer what the problem is.",
  },
  explanation_of_applicable_ground: {
    en: "Explain your situation",
    tl: "Ipaliwanag ang batayan ng aplikasyon",
    missing: "Say why the statements you ticked are true for you.",
  },
};

/** Recorded for employer and position when there is none: the paper says "put N/A". */
export const NOT_APPLICABLE = "N/A";

/** The steps that hold declaration answers; documents and review hold none. */
export type DeclarationStep = "about" | "income" | "case";

export type ProblemKey = keyof DeclarationDraft | "has_employer";

export interface FieldProblem {
  key: ProblemKey;
  message: string;
}

/**
 * A Philippine landline or mobile, written any common way: `0917 123 4567`, `+63 917…`,
 * `(02) 8123-4567`. Not stricter than that: a lawyer only needs a number that can be dialled.
 */
export function isValidPhContact(value: string): boolean {
  const compact = value.trim().replace(/[\s().-]/g, "").replace(/^\+63/, "0");
  return /^0\d{9,10}$/.test(compact);
}

/** Pesos as digits, with optional thousands commas and centavos. The ₱ is the field's, not the value's. */
export function isValidIncome(value: string): boolean {
  return /^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(value.trim());
}

/**
 * "12000" → "PHP 12,000", so the reviewer and the printed declaration read pesos. "PHP", not
 * "₱": the PDF's built-in font has no peso sign. Anything else (older free-text answers) is kept.
 */
function formatIncome(value: string): string {
  const trimmed = value.trim();
  if (!isValidIncome(trimmed)) return trimmed;
  return `PHP ${Number(trimmed.replace(/,/g, "")).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/** The one problem with a single field, or null. Shown when the client leaves the field. */
export function fieldProblem(key: keyof typeof FIELD_LABELS, draft: DeclarationDraft): string | null {
  const value = draft[key].trim();
  if (!value) return REQUIRED_FIELDS.some((f) => f.key === key) ? FIELD_LABELS[key].missing : null;
  if (key === "contact_number" && !isValidPhContact(value)) {
    return "Enter a Philippine number, like 0917 123 4567 or +63 917 123 4567.";
  }
  if (key === "combined_monthly_family_income" && !isValidIncome(value)) {
    return "Enter numbers only, like 12,000.";
  }
  return null;
}

/**
 * Everything still wrong on a step, in the order the step asks it. `hasEmployer` is the
 * Yes/No the income step asks; it is not stored, only its N/A is.
 */
export function stepProblems(
  step: DeclarationStep,
  draft: DeclarationDraft,
  hasEmployer: boolean | null,
): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const check = (key: keyof typeof FIELD_LABELS) => {
    const message = fieldProblem(key, draft);
    if (message) problems.push({ key, message });
  };
  if (step === "about") {
    (["full_name", "city", "residence", "contact_number"] as const).forEach(check);
  } else if (step === "income") {
    check("sources_of_income");
    if (hasEmployer === null) {
      problems.push({ key: "has_employer", message: "Choose Yes or No." });
    } else if (hasEmployer && !draft.employer_name.trim()) {
      problems.push({ key: "employer_name", message: FIELD_LABELS.employer_name.missing });
    }
    check("combined_monthly_family_income");
  } else {
    check("legal_aid_services_sought");
    if (!hasClaimedGround(draft)) {
      problems.push({ key: "grounds", message: "Tick at least one statement that is true for you." });
    }
    check("explanation_of_applicable_ground");
  }
  return problems;
}

/** The income step's Yes/No: No records N/A for both; Yes clears an N/A but keeps a typed name. */
export function setHasEmployer(draft: DeclarationDraft, hasEmployer: boolean): DeclarationDraft {
  if (!hasEmployer) {
    return { ...draft, employer_name: NOT_APPLICABLE, position_in_employment: NOT_APPLICABLE };
  }
  const clear = (v: string) => (v === NOT_APPLICABLE ? "" : v);
  return {
    ...draft,
    employer_name: clear(draft.employer_name),
    position_in_employment: clear(draft.position_in_employment),
  };
}
