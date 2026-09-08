/** Basic representation of a user's metadata in the feed. */
export type UserInfo = {
  displayName?: string;
  profileUrl?: string;
};

/** Zustand store for managing a collection of user metadata. */
export type UserStore = {
  users: Record<string, UserInfo>;
  setUser: (pubkey: string, info: UserInfo) => void;
};