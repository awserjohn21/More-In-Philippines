import {
  formatScalar,
  humanizeFieldName,
  isEmptyForm,
  isRenderableForm,
  NOT_ANSWERED,
  toFormFields,
} from "../../components/Screening/submittedForm";

describe("humanizeFieldName", () => {
  it("reads snake_case and camelCase the same way", () => {
    expect(humanizeFieldName("combined_monthly_family_income")).toBe(
      "Combined monthly family income",
    );
    expect(humanizeFieldName("combinedMonthlyFamilyIncome")).toBe(
      "Combined monthly family income",
    );
  });

  it("leaves acronyms alone", () => {
    // "Ibp number" would be wrong on a form that names a real body.
    expect(humanizeFieldName("IBP_number")).toBe("IBP number");
    expect(humanizeFieldName("applicant_TIN")).toBe("Applicant TIN");
  });

  it("keeps digits attached to their word", () => {
    expect(humanizeFieldName("annex_b1_signed")).toBe("Annex b1 signed");
  });

  it("falls back to the raw key when there is nothing to split", () => {
    expect(humanizeFieldName("")).toBe("");
    expect(humanizeFieldName("__")).toBe("__");
  });
});

describe("formatScalar", () => {
  it("distinguishes a declined checkbox from an unanswered one", () => {
    // The §3 grounds are checkboxes. Rendering `false` as "not answered" would erase the
    // difference between a ground the applicant declined and one they never saw.
    expect(formatScalar(false)).toBe("No");
    expect(formatScalar(true)).toBe("Yes");
    expect(formatScalar(null)).toBe(NOT_ANSWERED);
    expect(formatScalar(undefined)).toBe(NOT_ANSWERED);
  });

  it("keeps a zero rather than treating it as blank", () => {
    // A declared monthly income of 0 is a meaningful answer on an indigency form.
    expect(formatScalar(0)).toBe("0");
  });

  it("treats whitespace-only text as unanswered", () => {
    expect(formatScalar("   ")).toBe(NOT_ANSWERED);
    expect(formatScalar("  Juan Dela Cruz  ")).toBe("Juan Dela Cruz");
  });

  it("does not render a non-finite number as a number", () => {
    expect(formatScalar(NaN)).toBe(NOT_ANSWERED);
    expect(formatScalar(Infinity)).toBe(NOT_ANSWERED);
  });
});

describe("toFormFields", () => {
  it("preserves the order the form submitted its keys in", () => {
    // Order is the submitting form's choice, and likelier to follow the statutory sequence
    // than any sort applied here.
    const fields = toFormFields({ zeta: 1, alpha: 2, middle: 3 });
    expect(fields.map((f) => f.label)).toEqual(["Zeta", "Alpha", "Middle"]);
  });

  it("renders a list of checkbox grounds as a list", () => {
    const [field] = toFormFields({
      grounds_applied_for: ["No sufficient property", "Cannot afford the services"],
    });
    expect(field).toEqual({
      kind: "list",
      label: "Grounds applied for",
      values: ["No sufficient property", "Cannot afford the services"],
    });
  });

  it("says None for an empty list rather than dropping the field", () => {
    const [field] = toFormFields({ supporting_documents: [] });
    // §5 asks for supporting documents "if any", so none is a valid, reportable answer.
    expect(field).toEqual({ kind: "value", label: "Supporting documents", value: "None" });
  });

  it("nests an object as a group", () => {
    const [field] = toFormFields({ personal_details: { full_name: "Juan", age: 41 } });
    expect(field).toEqual({
      kind: "group",
      label: "Personal details",
      fields: [
        { kind: "value", label: "Full name", value: "Juan" },
        { kind: "value", label: "Age", value: "41" },
      ],
    });
  });

  it("numbers a list of objects so a reviewer can refer to one", () => {
    const [field] = toFormFields({ documents: [{ name: "A" }, { name: "B" }] });
    expect(field.kind).toBe("group");
    if (field.kind !== "group") throw new Error("expected a group");
    expect(field.fields.map((f) => f.label)).toEqual(["Documents 1", "Documents 2"]);
  });

  it("renders an unknown field instead of ignoring it", () => {
    // The whole point of reading the blob structurally: a field added on the submitting side
    // shows up here with no change, rather than being silently omitted from a statutory form.
    const fields = toFormFields({ some_field_nobody_planned_for: "value" });
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ label: "Some field nobody planned for" });
  });

  it("stops nesting at a depth cap instead of recursing without bound", () => {
    const deep = { a: { b: { c: { d: { e: { f: "bottom" } } } } } };
    // It must still terminate and still show the data, just as JSON past the cap.
    expect(JSON.stringify(toFormFields(deep))).toContain("bottom");
  });

  it("returns nothing for a blob that is not an object", () => {
    for (const notAnObject of ["a string", 42, null, undefined, ["a", "b"]]) {
      expect(toFormFields(notAnObject)).toEqual([]);
    }
  });
});

describe("form blob predicates", () => {
  it("separates a form submitted empty from no form at all", () => {
    // `{}` means the client submitted the form with nothing in it — a finding, not an absence.
    expect(isEmptyForm({})).toBe(true);
    expect(isEmptyForm({ a: 1 })).toBe(false);
    expect(isEmptyForm(null)).toBe(false);
  });

  it("flags a blob that cannot be laid out as fields", () => {
    expect(isRenderableForm({})).toBe(true);
    expect(isRenderableForm(["a"])).toBe(false);
    expect(isRenderableForm("a string")).toBe(false);
    expect(isRenderableForm(null)).toBe(false);
  });
});
