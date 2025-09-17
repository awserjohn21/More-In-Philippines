import { create } from 'zustand';

type UserInfo = {
  displayName?: string;
  profileUrl?: string;
};

type UserStore = {
  users: Record<string, UserInfo>;
  setUser: (pubkey: string, info: UserInfo) => void;
};

export const useUserStore = create<UserStore>((set) => ({
  users: {},
  // In userStore.tsx, modify setUser to ensure proper reference updates:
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
