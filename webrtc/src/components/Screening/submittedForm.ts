/**
 * Turns a submitted pro-bono form into something a reviewer can read.
 *
 * `form_data` is deliberately opaque end to end — `serde_json::Value` in Rust, `unknown` in
 * TypeScript — because the form belongs to the submission flow and its shape will keep moving
 * while that is built. So this reads the blob structurally rather than by field name: nothing
 * here knows that Annex "B" has seven sections, and adding or renaming a field on the
 * submitting side needs no change on this side.
 *
 * The trade is that labels are only as good as the keys, which is the right way round — a
 * field the reviewer has never seen still renders, where a hardcoded layout would silently
 * omit it. That matters for a statutory declaration: a form that quietly drops an answer is
 * worse than one that shows it under an ugly heading.
 */

/** A form flattened into what the dialog can render. */
export type FormField =
  | { kind: "value"; label: string; value: string }
  | { kind: "list"; label: string; values: string[] }
  | { kind: "group"; label: string; fields: FormField[] };

/** Shown wherever the client left an answer blank, so an omission is visible rather than absent. */
export const NOT_ANSWERED = "—";

/** Past this, a pathological blob is dumped as JSON instead of nested into oblivion. */
const MAX_DEPTH = 4;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * `combined_monthly_family_income` / `combinedMonthlyFamilyIncome` → "Combined monthly family
 * income". Acronyms are left alone, so an `IBP` or `TIN` key does not come back as "Ibp".
 */
export function humanizeFieldName(key: string): string {
  const words = key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) return key;

  return words
    .map((word, index) => {
      if (/^[A-Z0-9]{2,}$/.test(word)) return word;
      const lower = word.toLowerCase();
      return index === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(" ");
}

/** A single JSON scalar as display text. */
export function formatScalar(value: unknown): string {
  if (value === null || value === undefined) return NOT_ANSWERED;
  // Checkbox answers ("no real property over ₱300,000") are the §3 grounds, and reading a bare
  // `false` as "not answered" would lose the difference between declined and unanswered.
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : NOT_ANSWERED;
  if (typeof value === "string") return value.trim() === "" ? NOT_ANSWERED : value.trim();
  return JSON.stringify(value);
}

function fieldFor(label: string, value: unknown, depth: number): FormField {
  if (Array.isArray(value)) {
    if (value.length === 0) return { kind: "value", label, value: "None" };

    if (value.every((entry) => !isPlainObject(entry) && !Array.isArray(entry))) {
      return { kind: "list", label, values: value.map(formatScalar) };
    }

    // A list of objects — supporting documents, say. Number them so a reviewer can refer to one.
    return {
      kind: "group",
      label,
      fields: value.map((entry, index) => fieldFor(`${label} ${index + 1}`, entry, depth + 1)),
    };
  }

  if (isPlainObject(value)) {
    if (depth >= MAX_DEPTH) {
      return { kind: "value", label, value: JSON.stringify(value) };
    }
    const fields = toFormFields(value, depth + 1);
    return fields.length === 0
      ? { kind: "value", label, value: NOT_ANSWERED }
      : { kind: "group", label, fields };
  }

  return { kind: "value", label, value: formatScalar(value) };
}

/**
 * Normalises a form blob into renderable fields. Key order is preserved — it is the order the
 * submitting form chose, which is likelier to match the statutory sequence than any sort here.
 */
export function toFormFields(data: unknown, depth = 0): FormField[] {
  if (!isPlainObject(data)) return [];
  return Object.entries(data).map(([key, value]) =>
    key === "grounds" && isGroundsGroup(value)
      ? groundsField(value)
      : fieldFor(humanizeFieldName(key), value, depth),
  );
}

function isGroundsGroup(value: unknown): value is Record<string, boolean> {
  return isPlainObject(value) && Object.values(value).every((v) => typeof v === "boolean");
}

/**
 * The §3 grounds, the one place this reader knows a field by name: a bare "No" beside "No real
 * property over PHP 300000" read as owning property. Claimed first, so the lawyer reads the case
 * being made before what was left unticked.
 */
function groundsField(grounds: Record<string, boolean>): FormField {
  const rows = Object.entries(grounds).map(([key, claimed]) => ({
    kind: "value" as const,
    label: humanizeFieldName(key),
    value: claimed ? "Claimed" : "Not claimed",
  }));
  return {
    kind: "group",
    label: "Grounds",
    fields: [...rows.filter((r) => r.value === "Claimed"), ...rows.filter((r) => r.value !== "Claimed")],
  };
}

/**
 * Whether the blob can be rendered as fields at all. A form that is not an object (a bare
 * string, an array, a number) is still shown, but as raw JSON — the reviewer sees exactly what
 * was submitted rather than a page that pretends nothing arrived.
 */
export function isRenderableForm(data: unknown): boolean {
  return isPlainObject(data);
}

/** True for `{}` — submitted, but with nothing in it. */
export function isEmptyForm(data: unknown): boolean {
  return isPlainObject(data) && Object.keys(data).length === 0;
}
