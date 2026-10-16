/** Unset, empty, "true" or "1" means on; only "false" or "0" turns the web lawyer signup off. */
export function parseWebLawyerSignup(raw: unknown): boolean {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return !(v === "false" || v === "0");
}
