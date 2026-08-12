// Predefined practice-area vocabulary. Stored per-lawyer in Postgres (`lawyer_practice_areas`)
// and mirrored into the lawyer's Nostr kind-0 `specialization` field.
export const PRACTICE_AREAS = [
  "Corporate & M&A",
  "Litigation",
  "Family & Estate",
  "Real Estate",
  "Labor & Employment",
  "Immigration",
  "Criminal Defense",
  "Bankruptcy",
] as const;

export type PracticeArea = typeof PRACTICE_AREAS[number];
