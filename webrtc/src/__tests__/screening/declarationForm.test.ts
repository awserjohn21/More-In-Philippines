import {
  buildFormData,
  hasClaimedGround,
  missingRequiredFields,
  REQUIRED_FIELDS,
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
  combined_monthly_family_income: "PHP 9,000",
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

  it("renders grounds as Yes/No through the reviewer, not as a list of ticked strings", () => {
    const data = buildFormData(
      filled({ grounds: { ...EMPTY_DECLARATION.grounds, no_real_property_over_PHP_300000: true } }),
    );
    const groundsGroup = toFormFields(data).find((f) => f.label === "Grounds");

    expect(groundsGroup?.kind).toBe("group");
    const values = groundsGroup?.kind === "group"
      ? groundsGroup.fields.map((f) => (f.kind === "value" ? f.value : null))
      : [];
    expect(values).toContain("Yes");
    expect(values).toContain("No");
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
