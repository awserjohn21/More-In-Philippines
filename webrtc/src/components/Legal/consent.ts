/**
 * Consent for the browser storage that is genuinely optional.
 *
 * MIL - Online runs no analytics, no advertising and no third-party trackers, so almost
 * everything it stores is strictly necessary: the refresh-token cookie that keeps you signed
 * in, the account blob holding your Nostr identity, the IndexedDB rows holding your MLS chat
 * keys. None of that can be declined without declining the product, and a toggle pretending
 * otherwise would be worse than no toggle — it would misstate what the platform does.
 *
 * What IS optional is diagnostics: the local video-call stats panel's history, and the log
 * snapshot attached to a support ticket. Both exist to make a fault reportable, neither is
 * needed to hold a consultation. So those are what the banner actually governs, and refusing
 * them genuinely stops the writing.
 *
 * Stored per browser, not per account: the choice has to survive logout and be answerable
 * before anyone signs in.
 */

const STORAGE_KEY = "privacy.diagnosticsConsent";

export type ConsentChoice = "granted" | "denied";

/** Fired on the window whenever the choice changes, so open components re-read it. */
export const CONSENT_CHANGED_EVENT = "ad-consent-changed";

/**
 * Reads the stored choice, or null if nobody has answered yet.
 *
 * Every read is guarded: localStorage throws outright in a private window with site data
 * blocked, and a thrown accessor here would take down whatever rendered the banner.
 */
export function getConsentChoice(): ConsentChoice | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw === "granted" || raw === "denied" ? raw : null;
  } catch {
    return null;
  }
}

/**
 * True only on an explicit "granted".
 *
 * Unanswered counts as denied, not as permission: diagnostics must not start accumulating in
 * the gap between first paint and someone reading the banner.
 */
export function diagnosticsAllowed(): boolean {
  return getConsentChoice() === "granted";
}

/** Records the choice and notifies anything already mounted. */
export function setConsentChoice(choice: ConsentChoice): void {
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // A browser that refuses the write still gets the in-session behaviour below; the banner
    // simply reappears next visit. Failing the click outright would be worse.
  }
  window.dispatchEvent(new CustomEvent(CONSENT_CHANGED_EVENT, { detail: choice }));
}

/**
 * Clears diagnostics already written before consent was declined.
 *
 * Called on "denied" so the answer is retroactive: a visitor who declines should not be left
 * with data the page collected while the banner was still on screen.
 */
export function purgeDiagnosticsStorage(): void {
  try {
    localStorage.removeItem("adVideoStats");
  } catch {
    // Nothing to do — the data is unreachable to us either way.
  }
}
