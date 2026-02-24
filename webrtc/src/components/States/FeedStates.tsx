import { create } from 'zustand';
import { type UserStore } from './FeedTypes';

/** Zustand store for global user metadata caching. */
export const useUserStore = create<UserStore>((set) => ({
  users: {},
  setUser: (pubkey, info) =>
    set((state) => {
      const existingUser = state.users[pubkey] || {};
      const updatedUser = { ...existingUser, ...info };

      return {
        users: {
          ...state.users,
          [pubkey]: updatedUser,
        },
      };
    }),
}));