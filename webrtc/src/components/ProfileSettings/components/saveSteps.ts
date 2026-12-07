// Names the steps shown while the profile saves, so the user sees which part is running or
// stalled. This runs when the user presses Update Profile on their profile. They would report a
// step that never finishes, a missing or wrong step, or "Address not found on the map".

export type SaveStepId = "country" | "photo" | "banner" | "address" | "profile" | "lawyerCard";

export interface SaveStep {
  id: SaveStepId;
  /** The step ran but found nothing: geocoding is best effort and never fails the save. */
  missed?: boolean;
}

export type StepState = "todo" | "now" | "done";

const LABELS: Record<SaveStepId, Record<StepState, string>> = {
  country: { todo: "Save your country", now: "Saving your country…", done: "Country saved" },
  photo: { todo: "Upload your photo", now: "Uploading your photo…", done: "Photo uploaded" },
  banner: { todo: "Upload your banner", now: "Uploading your banner…", done: "Banner uploaded" },
  address: { todo: "Find your address on the map", now: "Finding your address on the map…", done: "Address found" },
  profile: { todo: "Save your profile", now: "Saving your profile…", done: "Profile saved" },
  lawyerCard: { todo: "Update your lawyer card", now: "Updating your lawyer card…", done: "Lawyer card updated" },
};

/** The steps one save will run, in the order the Account tab's submit runs them. */
export function planSaveSteps(o: {
  countryChanged: boolean;
  photo: boolean;
  banner: boolean;
  address: boolean;
  isLawyer: boolean;
}): SaveStep[] {
  const ids: SaveStepId[] = [];
  if (o.countryChanged) ids.push("country");
  if (o.photo) ids.push("photo");
  if (o.banner) ids.push("banner");
  if (o.address) ids.push("address");
  ids.push("profile");
  if (o.isLawyer) ids.push("lawyerCard");
  return ids.map((id) => ({ id }));
}

export function stepLabel(step: SaveStep, state: StepState): string {
  if (step.id === "address" && step.missed && state === "done") return "Address not found on the map";
  return LABELS[step.id][state];
}
