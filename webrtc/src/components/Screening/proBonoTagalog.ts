// The English and Tagalog wording of the Pro Bono request form's headings and labels, so a client who
// reads Tagalog can switch the questions over. A wrong or missing line leaves that label in English.
// This runs when a client outside the Philippines opens "Request Pro Bono" and when they report
// "I don't understand this question".

export type Lang = "en" | "tl";
type Pair = Record<Lang, string>;

/**
 * Annex B's own Tagalog (`declarationForm.ts`, `ProBonoSteps.tsx`) wherever Annex B has the line;
 * the few it has no equivalent for were checked by a Filipino speaker before release.
 */
export const COPY = {
  personalDetails: { en: "Personal Details", tl: "Mga Personal na Detalye" },
  sourcesOfIncome: { en: "Source/s of income", tl: "Kabuhayan / Trabaho" },
  familyIncome: { en: "Combined monthly family income", tl: "Buwanang kita ng pamilya" },
  familyNote: {
    en: "“Family” includes the parents, sibling/s, spouse, and child/children of the applicant. Say which currency you mean.",
    tl: "Kabilang sa “pamilya” ang mga magulang, kapatid, asawa, at anak ng aplikante.",
  },
  legalAidHeading: {
    en: "Brief Description of the Legal Aid Services Sought",
    tl: "Maikling Pagsasalaysay ng Tulong Legal na Nais Matanggap",
  },
  legalAid: { en: "Legal aid sought", tl: "Tulong legal na hinihiling" },
  explanationHeading: { en: "Explanation of Applicable Ground", tl: "Ipaliwanag ang batayan ng aplikasyon" },
  explanation: { en: "Explain why you can't pay for a lawyer", tl: "Kalagayang pinansyal ng aplikante" },
  documentsHeading: {
    en: "Supporting Documents Presented, if any",
    tl: "Mga dokumentong kalakip ng aplikasyon, kung mayroon man",
  },
  documents: { en: "Supporting documents", tl: "Mga dokumentong kalakip" },
  naRule: {
    en: "Put N/A in any box that does not apply to you.",
    tl: "Isulat ang N/A sa kahon na hindi naaangkop sa inyo.",
  },
} satisfies Record<string, Pair>;
