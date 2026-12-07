import { useEffect, useMemo } from "react";
import { Outlet } from "react-router-dom";
import { useIsEmbedded } from "../../hooks/useAppNavigate";
import { ThemeProvider, CssBaseline } from "@mui/material";
import { useThemeState } from "../States/ThemeState";
import { useBrandingState } from "../States/BrandingState";
import { lightTheme, darkTheme, applyBranding } from "../../theme";
import { useEmbedTheme } from "./useEmbedTheme";
import { useAlertTheme } from "../States/AlertThemeState";

/**
 * Supplies the mode-aware theme (+ a matching `CssBaseline`) to every
 * authenticated route, as a layout route wrapping `<Outlet/>` rather than
 * something `ProtectedRoute` does inline. Extracted per the plan doc's own
 * "known architectural debt" note (mixing an auth-guard's concern with a
 * theming concern) — this split was needed for real: the Client/Lawyer tab
 * bars now live in their own persistent layout routes (`ClientLayout.tsx` /
 * `LawyerLayout.tsx`) *outside* each individual page's own `ProtectedRoute`,
 * so they survive navigation between tabs (enabling a real sliding tab
 * animation instead of a fresh top-bar mount per page) — but they still need
 * the dark-mode-aware theme, which previously only existed inside
 * `ProtectedRoute`'s per-route wrapping. Auth-checking itself stays entirely
 * in `ProtectedRoute`, unchanged — this component has no opinion on auth.
 */
export default function AuthenticatedThemeProvider() {
  const stored = useThemeState((state) => state.mode);
  // The toggle that sets `stored` lives in the top bars the embed omits, so a stored choice
  // there could never be changed back: the embedding app's own mode decides instead.
  const embedded = useIsEmbedded();
  const embed = useEmbedTheme();
  const mode = embedded ? embed.mode : stored;
  const branding = useBrandingState((s) => s.branding);
  const loadBranding = useBrandingState((s) => s.load);

  useEffect(() => {
    void loadBranding();
  }, [loadBranding]);

  // Memoised because `createTheme` on every render would hand ThemeProvider a new object each
  // time and re-render the whole authenticated tree.
  const theme = useMemo(
    // MIL - Offline owns the embed's look, so a Host accent would clash with the app around it:
    // the embed takes the organization's colours for the app's mode from the server, not the
    // raw Host colours, which were picked against a light page.
    () => (embedded ? embed.theme : applyBranding(mode === "dark" ? darkTheme : lightTheme, branding)),
    [embedded, embed.theme, mode, branding],
  );

  // CSS modules cannot read the MUI theme, and nothing marks the mode on the DOM, so every
  // `.module.css` in the app was pinned to its light-mode colours — a white modal with dark
  // text sitting on a dark app. Publishing the palette as custom properties on :root lets
  // those files follow the theme without each one growing a JS-set wrapper.
  useEffect(() => {
    const root = document.documentElement;
    const vars: Record<string, string> = {
      "--app-surface": theme.palette.background.paper,
      "--app-surface-2": theme.palette.brand.surface2,
      "--app-bg": theme.palette.background.default,
      "--app-text": theme.palette.text.primary,
      "--app-text-muted": theme.palette.text.secondary,
      "--app-border": theme.palette.divider,
      "--app-accent": theme.palette.primary.main,
      "--app-on-accent": theme.palette.primary.contrastText,
      "--app-danger": theme.palette.error.main,
      // `.light` entries in this theme are alpha tints, which is exactly what a soft
      // callout background wants — they read correctly on either ground.
      "--app-accent-soft": theme.palette.primary.light,
      "--app-danger-soft": theme.palette.error.light,
      // The scrim sits over the page in both modes, so it deepens rather than inverting.
      "--app-scrim": mode === "dark" ? "rgba(0,0,0,0.7)" : "rgba(0,0,0,0.5)",
    };
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  }, [theme, mode]);

  // The toasts and confirm dialogs render above this provider, under the always-light root theme,
  // so they get this one handed over the same way the CSS modules get the variables above.
  useEffect(() => {
    useAlertTheme.getState().setTheme(theme);
    return () => {
      if (useAlertTheme.getState().theme === theme) useAlertTheme.getState().setTheme(null);
    };
  }, [theme]);

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Outlet />
    </ThemeProvider>
  );
}
