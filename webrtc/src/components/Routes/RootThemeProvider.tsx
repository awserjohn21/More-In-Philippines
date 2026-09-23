import { useEffect, useMemo, type ReactNode } from "react";
import { ThemeProvider, CssBaseline } from "@mui/material";
import { useBrandingState } from "../States/BrandingState";
import { lightTheme, applyBranding } from "../../theme";

/**
 * The app-wide theme, branded.
 *
 * Counterpart to `AuthenticatedThemeProvider`, which covers routes behind a login and follows
 * the dark/light toggle. This one wraps everything, so it is what the landing page, the login
 * screens and the invite-redemption page render under — the pages a client sees *before* they
 * have an account, and therefore the ones where a firm's own colours matter most. Until now
 * they took `lightTheme` verbatim and a white-labelled instance still greeted visitors in
 * MIL - Online's palette.
 *
 * Always light: there is no mode toggle before login, and the toggle's store is per-account.
 * Authenticated routes re-apply the same branding over whichever mode is chosen, so a value
 * set here is not overridden, just re-derived.
 *
 * Fetching the branding is this component's job because it is the outermost thing that needs
 * it; `load()` is idempotent, so the authenticated provider mounting later is a no-op. A
 * failed fetch leaves the built-in palette rather than blocking first paint — branding is
 * decoration, and a login page that will not render is a worse outcome than an unbranded one.
 */
export default function RootThemeProvider({ children }: { children: ReactNode }) {
  const branding = useBrandingState((s) => s.branding);
  const loadBranding = useBrandingState((s) => s.load);

  useEffect(() => {
    void loadBranding();
  }, [loadBranding]);

  // The browser tab and bookmark name. `index.html` ships the built-in title, which is what a
  // visitor sees until this resolves; branding only replaces it, so an instance that sets none
  // keeps exactly that.
  useEffect(() => {
    const name = branding.product_name?.trim();
    if (name) document.title = name;
  }, [branding.product_name]);

  // Memoised: `createTheme` on every render hands ThemeProvider a new object each time and
  // re-renders the entire app below it.
  const theme = useMemo(() => applyBranding(lightTheme, branding), [branding]);

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {children}
    </ThemeProvider>
  );
}
