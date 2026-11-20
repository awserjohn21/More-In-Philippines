// Whether the MoreInLaw app, when it frames this page, is drawn light or dark. The app says so in the
// address it opens and again whenever its Appearance setting changes. With nothing said, as an
// older app does, the embedded page stays dark, as it always was.
//
// If an embedded tab stays dark after the app turned light, or does not change when the setting
// does, the app's message never reached this state.

import { create } from 'zustand';
import type { ThemeMode } from '../../theme';

export const useEmbedModeState = create<{ mode: ThemeMode | null; set: (mode: ThemeMode | null) => void }>(
  (set) => ({ mode: null, set: (mode) => set({ mode }) }),
);
