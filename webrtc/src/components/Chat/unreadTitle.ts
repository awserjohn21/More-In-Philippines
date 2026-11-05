// The browser tab's title: the page's name in front of the product name, and the unread-message
// count in front of both, "(2) Schedule - MoreInLaw", so a tab can be told apart from the others
// and a new message is noticed while MoreInLaw sits in a background tab. The client and lawyer top
// bars report the same count their Messages badge shows; each page reports its own name; the
// title clears when the count reaches zero or on logout.
import { useEffect } from "react";
import { create } from "zustand";

export const useUnreadTitleCount = create<{ unread: number; label: string | null }>(() => ({
  unread: 0,
  label: null,
}));

export function pageTitle(name: string, unread: number, label?: string | null): string {
  const base = label ? `${label} - ${name}` : name;
  if (unread <= 0) return base;
  return `(${unread > 99 ? "99+" : unread}) ${base}`;
}

/**
 * Called by the top bars, which own the unread count. They only report it: the title itself is
 * written in one place (RootThemeProvider), because a parent's effects run after its children's
 * and a second writer would be overwritten whenever branding loads.
 */
export function useUnreadInTitle(unread: number): void {
  useEffect(() => {
    useUnreadTitleCount.setState({ unread });
  }, [unread]);
  useEffect(() => () => useUnreadTitleCount.setState({ unread: 0 }), []);
}

/**
 * Called by a page to name its tab. Reports only, for the same reason as `useUnreadInTitle`.
 * Pass `null` while the page's details are still loading to fall back to the product name.
 * Names must never include a person's name: tab titles show in screen-share and synced history.
 */
export function usePageTitle(label: string | null): void {
  useEffect(() => {
    useUnreadTitleCount.setState({ label });
  }, [label]);
  useEffect(() => () => useUnreadTitleCount.setState({ label: null }), []);
}
