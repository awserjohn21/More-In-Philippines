import { create } from 'zustand';

export type ServerStatusState = {
  /** True while the backend is not answering at all (no response, or a bare proxy 503). */
  unavailable: boolean;
  setUnavailable: (value: boolean) => void;
};

export const useServerStatusState = create<ServerStatusState>((set) => ({
  unavailable: false,
  setUnavailable: (unavailable) => set({ unavailable }),
}));
