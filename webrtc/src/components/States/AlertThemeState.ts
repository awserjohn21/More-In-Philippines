// Which colours the pop-up messages and confirm dialogs use, the logout warning among them. They
// are drawn above the app's always-light root theme, so on their own they stayed light while the
// rest of the app was in dark mode. If a confirm dialog or toast shows the wrong light/dark colours,
// start here.
import { create } from "zustand";
import type { Theme } from "@mui/material";

/**
 * The theme of the signed-in page on screen, for the toasts and confirm dialogs in
 * `AlertContext`. Published by `AuthenticatedThemeProvider`; null where no signed-in page is
 * showing, such as the landing and login pages.
 */
export const useAlertTheme = create<{ theme: Theme | null; setTheme: (theme: Theme | null) => void }>((set) => ({
  theme: null,
  setTheme: (theme) => set({ theme }),
}));
