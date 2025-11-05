type UserInfo = {
  displayName?: string;
  profileUrl?: string;
};

export type UserStore = {
  users: Record<string, UserInfo>;
  setUser: (pubkey: string, info: UserInfo) => void;
};