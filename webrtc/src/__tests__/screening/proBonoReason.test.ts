import {
  composeReason,
  EMPTY_PRO_BONO_DRAFT,
  parseReason,
  proBonoErrors,
  requiredDoneCount,
  type ProBonoDraft,
} from "../../components/Screening/proBonoReason";

const complete: ProBonoDraft = {
  sourcesOfIncome: "Part-time cleaning work",
  familyIncome: "JPY 90,000",
  legalAid: "My landlord kept my deposit and stopped answering.",
  explanation: "I lost my job in August and support two children.",
  documents: "",
};

describe("the Pro Bono request text", () => {
  it("composeReason follows Annex B's order, labelled, and drops an empty optional part", () => {
    expect(composeReason(complete)).toBe(
      "Source/s of income: Part-time cleaning work\n" +
        "Combined monthly family income: JPY 90,000\n" +
        "Legal aid sought: My landlord kept my deposit and stopped answering.\n" +
        "Explanation: I lost my job in August and support two children.",
    );
    expect(composeReason({ ...complete, documents: "The lease" })).toMatch(/\nSupporting documents: The lease$/);
  });

  it("composeReason trims each answer", () => {
    expect(composeReason({ ...complete, legalAid: "  Deposit not returned, please help.  \n" })).toMatch(
      /\nLegal aid sought: Deposit not returned, please help\.\n/,
    );
  });

  it("proBonoErrors names every missing required part, blank and too short", () => {
    expect(Object.keys(proBonoErrors(EMPTY_PRO_BONO_DRAFT)).sort()).toEqual([
      "explanation",
      "familyIncome",
      "legalAid",
      "sourcesOfIncome",
    ]);
    const short = proBonoErrors({ ...complete, legalAid: "help", explanation: "   \n " });
    expect(short.legalAid).toMatch(/a little more/);
    expect(short.explanation).toMatch(/why you can't pay/i);
  });

  it("proBonoErrors accepts N/A for the income answers", () => {
    expect(proBonoErrors({ ...complete, sourcesOfIncome: "N/A", familyIncome: "N/A" })).toEqual({});
  });

  it("proBonoErrors is empty for a complete draft; the optional part never errors", () => {
    expect(proBonoErrors(complete)).toEqual({});
    expect(proBonoErrors({ ...complete, documents: "x" })).toEqual({});
  });

  it("requiredDoneCount counts the four required answers", () => {
    expect(requiredDoneCount(EMPTY_PRO_BONO_DRAFT)).toBe(0);
    expect(requiredDoneCount({ ...EMPTY_PRO_BONO_DRAFT, sourcesOfIncome: "N/A" })).toBe(1);
    expect(requiredDoneCount({ ...complete, explanation: "short" })).toBe(3);
    expect(requiredDoneCount(complete)).toBe(4);
  });

  it("parseReason reads back what composeReason wrote, including answers over several lines", () => {
    const draft = { ...complete, legalAid: "Deposit kept.\nHe stopped answering.", documents: "The lease" };
    expect(parseReason(composeReason(draft))).toEqual({
      sourcesOfIncome: draft.sourcesOfIncome,
      familyIncome: draft.familyIncome,
      legalAid: draft.legalAid,
      explanation: draft.explanation,
      documents: "The lease",
    });
  });

  it("parseReason returns nothing for a reason from the old one-box form", () => {
    expect(parseReason("I lost my job and cannot pay a lawyer.")).toEqual({});
    expect(parseReason("")).toEqual({});
  });
});
