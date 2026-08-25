import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { ThemeMode } from '../../theme';

export type ThemeState = {
  mode: ThemeMode;
  toggleMode: () => void;
  setMode: (mode: ThemeMode) => void;
};

/** Persisted (localStorage) dark/light mode preference for logged-in views. */
export const useThemeState = create<ThemeState>()(
  persist(
    (set) => ({
      mode: 'light',
      toggleMode: () => set((state) => ({ mode: state.mode === 'light' ? 'dark' : 'light' })),
      setMode: (mode) => set({ mode }),
    }),
    { name: 'autodrafter-theme-mode' }
  )
);
