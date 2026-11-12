import {
  buildFormData,
  hasClaimedGround,
  isValidIncome,
  isValidPhContact,
  missingRequiredFields,
  REQUIRED_FIELDS,
  setHasEmployer,
  stepProblems,
  EMPTY_DECLARATION,
  GROUND_LABELS,
  type DeclarationDraft,
} from "../../components/Screening/declarationForm";
import { humanizeFieldName, toFormFields } from "../../components/Screening/submittedForm";

/**
 * These assert the contract between the form and the finished reviewer side, which reads
 * `form_data` structurally. Each case here corresponds to a rule that, if broken, degrades
 * silently — the reviewer would still render something, just the wrong thing.
 */
const filled = (over: Partial<DeclarationDraft> = {}): DeclarationDraft => ({
  ...EMPTY_DECLARATION,
  city: "Quezon City",
  full_name: "Juan Dela Cruz",
  residence: "12 Mabini St",
  contact_number: "0917 000 0000",
  sources_of_income: "Sari-sari store",
  employer_name: "N/A",
  position_in_employment: "N/A",
  combined_monthly_family_income: "9,000",
  legal_aid_services_sought: "Assistance with a land dispute",
  explanation_of_applicable_ground: "Income supports five dependants",
  ...over,
  grounds: { ...EMPTY_DECLARATION.grounds, ...(over.grounds ?? {}) },
});

describe("declaration form → form_data", () => {
  it("keeps a declined ground as false rather than dropping it", () => {
    const data = buildFormData(
      filled({ grounds: { ...EMPTY_DECLARATION.grounds, no_sufficient_money_or_property: true } }),
    );
    const grounds = data.grounds as Record<string, unknown>;

    // All four are present whatever the answer — an unticked box is a declined ground, and
    // omitting it would make it indistinguishable from one never shown.
    expect(Object.keys(grounds)).toHaveLength(4);
    expect(grounds.no_sufficient_money_or_property).toBe(true);
    expect(grounds.cannot_afford_legal_services_sought).toBe(false);
  });

  it("shows the reviewer claimed grounds first, as Claimed / Not claimed", () => {
    const data = buildFormData(
      filled({ grounds: { ...EMPTY_DECLARATION.grounds, no_real_property_over_PHP_300000: true } }),
    );
    const groundsGroup = toFormFields(data).find((f) => f.label === "Grounds");

    expect(groundsGroup?.kind).toBe("group");
    const rows = groundsGroup?.kind === "group"
      ? groundsGroup.fields.map((f) => (f.kind === "value" ? [f.label, f.value] : null))
      : [];
    // A bare "No" beside "No real property over PHP 300000" read as owning property.
    expect(rows[0]).toEqual(["No real property over PHP 300000", "Claimed"]);
    expect(rows.slice(1).every((r) => r?.[1] === "Not claimed")).toBe(true);
    expect(rows).toHaveLength(4);
  });

  it("gives the reviewer readable labels, preserving PHP and the amount", () => {
    expect(humanizeFieldName("combined_monthly_family_income")).toBe("Combined monthly family income");
    // Lowercase `php` would surface as "Php"; the key spells it in caps for this reason.
    expect(humanizeFieldName("no_real_property_over_PHP_300000")).toBe("No real property over PHP 300000");
  });

  it("emits keys in the order the paper form asks them", () => {
    expect(Object.keys(buildFormData(filled()))).toEqual([
      "city",
      "full_name",
      "residence",
      "contact_number",
      "sources_of_income",
      "employer_name",
      "position_in_employment",
      "combined_monthly_family_income",
      "legal_aid_services_sought",
      "grounds",
      "explanation_of_applicable_ground",
      "supporting_documents",
    ]);
  });

  it("drops blank supporting-document rows but keeps real ones", () => {
    const data = buildFormData(filled({ supporting_documents: ["Barangay certificate", "  ", ""] }));
    expect(data.supporting_documents).toEqual(["Barangay certificate"]);
  });

  it("covers all four printed grounds, in the printed order", () => {
    expect(GROUND_LABELS.map((g) => g.key)).toEqual(Object.keys(EMPTY_DECLARATION.grounds));
  });

  it("treats a declaration with no ground claimed as incomplete", () => {
    expect(hasClaimedGround(EMPTY_DECLARATION)).toBe(false);
    expect(
      hasClaimedGround(
        filled({ grounds: { ...EMPTY_DECLARATION.grounds, income_within_double_minimum_wage: true } }),
      ),
    ).toBe(true);
  });
});

describe("signed declaration attachment", () => {
  it("omits the key entirely when no signed copy was uploaded", () => {
    const data = buildFormData(filled());
    // Present-but-empty would render as "not answered" on the reviewer side, misreporting
    // "not signed yet" as an unanswered question.
    expect("signed_declaration_key" in data).toBe(false);
  });

  it("carries the key last, after the declaration's own answers", () => {
    const keys = Object.keys(buildFormData(filled(), "pro-bono-uploads/abc.bin"));
    expect(keys[keys.length - 1]).toBe("signed_declaration_key");
    expect(buildFormData(filled(), "pro-bono-uploads/abc.bin").signed_declaration_key)
      .toBe("pro-bono-uploads/abc.bin");
  });
});

describe("required fields", () => {
  it("reports every blank required field on an empty declaration", () => {
    const missing = missingRequiredFields(EMPTY_DECLARATION);
    expect(missing).toEqual(REQUIRED_FIELDS.map((f) => f.key));
  });

  it("reports none once they are answered", () => {
    expect(missingRequiredFields(filled())).toEqual([]);
  });

  it("treats whitespace as unanswered", () => {
    expect(missingRequiredFields(filled({ city: "   " }))).toEqual(["city"]);
  });

  it("leaves the form's own 'if any' fields optional", () => {
    // employer/position say "if any" on the paper, and §5 says "if any" too — requiring them
    // would be stricter than the instrument.
    const missing = missingRequiredFields(
      filled({ employer_name: "", position_in_employment: "", supporting_documents: [] }),
    );
    expect(missing).toEqual([]);
  });

  it("requires the §4 explanation, since it exists only to support §3", () => {
    expect(missingRequiredFields(filled({ explanation_of_applicable_ground: "" })))
      .toEqual(["explanation_of_applicable_ground"]);
  });
});

describe("steps", () => {
  it("names every blank field of a step, in the order the step asks them", () => {
    expect(stepProblems("about", EMPTY_DECLARATION, null).map((p) => p.key))
      .toEqual(["full_name", "city", "residence", "contact_number"]);
    expect(stepProblems("about", filled(), null)).toEqual([]);
  });

  it("refuses a contact number that cannot be a Philippine number", () => {
    const problems = stepProblems("about", filled({ contact_number: "0917 12" }), null);
    expect(problems.map((p) => p.key)).toEqual(["contact_number"]);
    expect(problems[0].message).toMatch(/0917 123 4567/);
  });

  it("asks whether there is an employer, and for its name once the answer is yes", () => {
    const blankEmployer = filled({ employer_name: "", position_in_employment: "" });
    expect(stepProblems("income", blankEmployer, null).map((p) => p.key)).toEqual(["has_employer"]);
    expect(stepProblems("income", blankEmployer, true).map((p) => p.key)).toEqual(["employer_name"]);
    expect(stepProblems("income", setHasEmployer(blankEmployer, false), false)).toEqual([]);
  });

  it("refuses an income with letters in it", () => {
    expect(stepProblems("income", filled({ combined_monthly_family_income: "12k" }), false).map((p) => p.key))
      .toEqual(["combined_monthly_family_income"]);
  });

  it("needs at least one ground on the case step", () => {
    expect(stepProblems("case", filled(), null).map((p) => p.key)).toEqual(["grounds"]);
    expect(
      stepProblems("case", filled({ grounds: { ...EMPTY_DECLARATION.grounds, cannot_afford_legal_services_sought: true } }), null),
    ).toEqual([]);
  });

  it("covers every required field across the steps", () => {
    const keys = (["about", "income", "case"] as const)
      .flatMap((step) => stepProblems(step, EMPTY_DECLARATION, false).map((p) => p.key));
    for (const { key } of REQUIRED_FIELDS) expect(keys).toContain(key);
  });
});

describe("no employer", () => {
  it("records N/A for employer and position, as the paper form asks", () => {
    const draft = setHasEmployer(filled({ employer_name: "", position_in_employment: "" }), false);
    const data = buildFormData(draft);
    expect(data.employer_name).toBe("N/A");
    expect(data.position_in_employment).toBe("N/A");
  });

  it("clears the N/A again on yes, but keeps a name already typed", () => {
    expect(setHasEmployer(filled(), true).employer_name).toBe("");
    expect(setHasEmployer(filled({ employer_name: "ABC Laundry" }), true).employer_name).toBe("ABC Laundry");
  });
});

describe("number checks", () => {
  it.each(["0917 123 4567", "09171234567", "+63 917 123 4567", "+639171234567", "(02) 8123-4567"])(
    "accepts %s",
    (n) => expect(isValidPhContact(n)).toBe(true),
  );
  it.each(["0917 12", "917 123 4567", "+1 415 555 0100", "0917 123 4567 ext", "abc"])(
    "refuses %s",
    (n) => expect(isValidPhContact(n)).toBe(false),
  );

  it("takes plain amounts, with or without commas, and nothing else", () => {
    for (const ok of ["12000", "12,000", "9500.50", "0"]) expect(isValidIncome(ok)).toBe(true);
    for (const bad of ["12k", "1,20,00", "", "₱12,000", "-5"]) expect(isValidIncome(bad)).toBe(false);
  });

  it("stores a typed amount with its currency, so the reviewer and the PDF read pesos", () => {
    expect(buildFormData(filled({ combined_monthly_family_income: "12000" })).combined_monthly_family_income)
      .toBe("PHP 12,000");
    // A submission typed before the number field existed passes through as written.
    expect(buildFormData(filled({ combined_monthly_family_income: "PHP 9,000" })).combined_monthly_family_income)
      .toBe("PHP 9,000");
  });
});
