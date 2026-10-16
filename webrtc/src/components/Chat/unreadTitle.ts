// The unread-message count in the browser tab's title, "(2) MoreInLaw", so a new message is
// noticed while MoreInLaw sits in a background tab. The client and lawyer top bars report the
// same count their Messages badge shows; the title clears when it reaches zero or on logout.
import { useEffect } from "react";
import { create } from "zustand";

export const useUnreadTitleCount = create<{ unread: number }>(() => ({ unread: 0 }));

export function pageTitle(name: string, unread: number): string {
  if (unread <= 0) return name;
  return `(${unread > 99 ? "99+" : unread}) ${name}`;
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
