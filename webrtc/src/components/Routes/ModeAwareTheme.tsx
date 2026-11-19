import { useMemo, type ReactNode } from "react";
import { ThemeProvider } from "@mui/material";
import { useThemeState } from "../States/ThemeState";
import { useBrandingState } from "../States/BrandingState";
import { useTokenState } from "../States/AuthStates";
import { lightTheme, darkTheme, applyBranding } from "../../theme";
import { useEmbedTheme } from "./useEmbedTheme";
import { isEmbedPath } from "./embedRoutes";

/**
 * For UI mounted above the router (the guided tour, the 503 overlay), which sits outside
 * `AuthenticatedThemeProvider` and so rendered light on a dark app. Dark only applies to someone
 * signed in: the stored choice is per-account, and public pages are always light.
 */
export default function ModeAwareTheme({ children }: { children: ReactNode }) {
  const dark = useThemeState((s) => s.mode === "dark");
  const signedIn = useTokenState((s) => !!s.accessToken);
  const branding = useBrandingState((s) => s.branding);
  const embedded = useMemo(() => isEmbedPath(window.location.pathname), []);
  const embed = useEmbedTheme();
  const theme = useMemo(
    () => (embedded ? embed.theme : applyBranding(dark && signedIn ? darkTheme : lightTheme, branding)),
    [embedded, embed.theme, dark, signedIn, branding],
  );
  return <ThemeProvider theme={theme}>{children}</ThemeProvider>;
}
