// Whether the MoreInLaw app draws the organization's name and logo itself, above this page, so the
// page leaves out its own bar. Read once at start-up: the bridge page moves on to the real page
// and the address loses `org_header`. If two organization bars show in the app, a server without
// this change is serving the page, or the app opened it without `org_header=app`.
//
// The same address says whether the app is light or dark (`theme=light|dark`). An older app says
// nothing, and the page then stays dark. A wire contract with MoreInLaw - Offline's `portalPaths.ts`.

import { useEmbedModeState } from "../States/EmbedModeState";

let appDrawsHeader = false;

export function captureOrgHeaderChoice(search: string = window.location.search): void {
  const params = new URLSearchParams(search);
  appDrawsHeader = params.get("org_header") === "app";
  const theme = params.get("theme");
  useEmbedModeState.getState().set(theme === "light" || theme === "dark" ? theme : null);
}

export const appDrawsOrgHeader = (): boolean => appDrawsHeader;
