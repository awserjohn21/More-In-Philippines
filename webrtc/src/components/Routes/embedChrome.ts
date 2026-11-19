// Whether the MoreInLaw app draws the organization's name and logo itself, above this page, so the
// page leaves out its own bar. Read once at start-up: the bridge page moves on to the real page
// and the address loses `org_header`. If two organization bars show in the app, a server without
// this change is serving the page, or the app opened it without `org_header=app`.

let appDrawsHeader = false;

export function captureOrgHeaderChoice(search: string = window.location.search): void {
  appDrawsHeader = new URLSearchParams(search).get("org_header") === "app";
}

export const appDrawsOrgHeader = (): boolean => appDrawsHeader;
