// The Host dashboard's browser-tab title. It uses the sidebar's own label for the open tab, so
// the two cannot drift, and it never carries an applicant's or reporter's name or npub: tab
// titles show in screen-share and synced history. A report number is fine.
import { LOST_KEYS_PATH } from "./LostKeyReports/lostKeyReportsApi";
import { TAB_META, TAB_ORDER } from "./tabCatalog";

export function hostPageTitle(pathname: string, granted: boolean): string | null {
  const tabKey = TAB_ORDER.find((key) => {
    const p = TAB_META[key].path;
    return pathname === p || pathname.startsWith(`${p}/`);
  });
  if (!tabKey) return null;
  if (!granted) return "Tab not available";

  if (tabKey === "lawyers") {
    const rest = pathname.slice(TAB_META.lawyers.path.length).replace(/^\/+|\/+$/g, "");
    if (!rest) return TAB_META.lawyers.label;
    // A fixed segment, not an npub: an npub that merely starts with it is still an applicant.
    if (pathname === LOST_KEYS_PATH || pathname.startsWith(`${LOST_KEYS_PATH}/`)) {
      const id = pathname.slice(LOST_KEYS_PATH.length).replace(/^\/+|\/+$/g, "");
      return id ? `Lost-Key Report #${id}` : "Lost-Key Reports";
    }
    return "Application Review";
  }
  return TAB_META[tabKey].label;
}
