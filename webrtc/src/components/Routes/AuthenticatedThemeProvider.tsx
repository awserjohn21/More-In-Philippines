import { Outlet } from "react-router-dom";
import { ThemeProvider, CssBaseline } from "@mui/material";
import { useThemeState } from "../States/ThemeState";
import { lightTheme, darkTheme } from "../../theme";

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
  const mode = useThemeState((state) => state.mode);
  return (
    <ThemeProvider theme={mode === "dark" ? darkTheme : lightTheme}>
      <CssBaseline />
      <Outlet />
    </ThemeProvider>
  );
}
