import {
  getAiDisplay,
  getAiDisplayCompact,
} from "../../components/Screening/aiClassificationDisplay";

/**
 * These assertions are about what the copy is allowed to claim, not about exact wording.
 *
 * The classifier identifies the uploaded image and nothing else. Presenting it as a verdict on
 * the applicant is the failure mode worth a regression test: `db/dump.sql` seeds an approved
 * submission the model labelled `not_certificate_of_indigency` at 0.95, so a confident negative
 * has to stay reviewable rather than read as grounds to reject.
 */

const BOTH = [
  ["getAiDisplay", getAiDisplay],
  ["getAiDisplayCompact", getAiDisplayCompact],
] as const;

describe.each(BOTH)("%s", (_name, display) => {
  it("says nothing about verification or eligibility", () => {
    const messages = [
      display("certificate_of_indigency", 0.95),
      display("certificate_of_indigency", 0.4),
      display("not_certificate_of_indigency", 0.95),
      display("not_certificate_of_indigency", 0.4),
    ].map((result) => result.message.toLowerCase());

    for (const message of messages) {
      // "Verified" is a claim about authenticity the model never makes; the rest are claims
      // about the applicant or about the decision, which are the reviewer's alone.
      expect(message).not.toMatch(/verified|valid|eligib|qualif|approve|reject/);
    }
  });

  it("never renders a confident negative in the reject colour", () => {
    // `danger` is red, and the chip sits beside the Reject button. A document-type mismatch is
    // a reason to look closer, not a reason to reject — the seeded counterexample was approved.
    expect(display("not_certificate_of_indigency", 0.95).variant).toBe("warning");
    expect(display("not_certificate_of_indigency", 0.4).variant).toBe("warning");
  });

  it("keeps a confident match positive and an unsure match cautious", () => {
    expect(display("certificate_of_indigency", 0.95).variant).toBe("success");
    expect(display("certificate_of_indigency", 0.4).variant).toBe("warning");
  });

  it("reports a missing result as absent rather than as a negative", () => {
    for (const missing of [null, undefined, ""]) {
      const result = display(missing, null);
      expect(result).toEqual({ variant: "secondary", message: "No result" });
    }
  });

  it("passes an unrecognised label through instead of guessing", () => {
    // A new label from a retrained model must not be silently bucketed as a pass or a fail.
    const result = display("needs_human_review", 0.7);
    expect(result.variant).toBe("secondary");
    expect(result.message).toContain("needs_human_review");
  });

  it("omits the confidence suffix when the model reported none", () => {
    expect(display("certificate_of_indigency", null).message).not.toMatch(/[()%]/);
  });
});

describe("confidence rendering", () => {
  it("states confidence as a whole percentage", () => {
    expect(getAiDisplay("certificate_of_indigency", 0.918).message).toContain(
      "(92% confidence)",
    );
    // The compact variant drops the word to fit a chip, but keeps the number.
    expect(getAiDisplayCompact("certificate_of_indigency", 0.918).message).toContain("(92%)");
  });

  it("treats 0.8 as confident, and anything under it as not", () => {
    // The boundary is load-bearing: it decides between a green chip and an amber one.
    expect(getAiDisplayCompact("certificate_of_indigency", 0.8).variant).toBe("success");
    expect(getAiDisplayCompact("certificate_of_indigency", 0.79).variant).toBe("warning");
  });
});
