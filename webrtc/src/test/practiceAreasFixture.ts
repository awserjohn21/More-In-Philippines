/** The vocabulary `GET /db_api/practice_areas` returns on a freshly seeded database (migration 075).
 *  One shared array, so a mocked `usePracticeAreas` hands back a stable reference across renders. */
export const PRACTICE_AREAS_FIXTURE: string[] = [
  "Corporate & M&A",
  "Litigation",
  "Family & Estate",
  "Real Estate",
  "Labor & Employment",
  "Immigration",
  "Criminal Defense",
  "Bankruptcy",
];
