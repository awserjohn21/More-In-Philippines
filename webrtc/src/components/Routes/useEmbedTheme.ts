// The theme and mode for a page framed by the MoreInLaw app: the app's own mode and the
// organization's colours for it, or the dark look the embed always had when the app said nothing.
//
// If an embedded tab is the wrong mode or in the wrong colours, this is what picks them.

import { useMemo } from 'react';
import type { Theme } from '@mui/material';
import { buildEmbedTheme, embedTheme, type ThemeMode } from '../../theme';
import { useBrandingState } from '../States/BrandingState';
import { useEmbedModeState } from '../States/EmbedModeState';

export function useEmbedTheme(): { theme: Theme; mode: ThemeMode } {
  const embedMode = useEmbedModeState((s) => s.mode);
  const branding = useBrandingState((s) => s.branding);
  const theme = useMemo(
    () => (embedMode ? buildEmbedTheme(embedMode, branding) : embedTheme),
    [embedMode, branding],
  );
  return { theme, mode: embedMode ?? 'dark' };
}
