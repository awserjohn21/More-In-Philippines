/** Zustand store for Nostr network configuration and server selection. */
export type NostrType = {
  pubkey: string | null;
  setPubkey: (pk: string | null) => void;
  relays: string[];
  setRelays: (relays: string[]) => void;
  servers: string[];
  setServers: (servers: string[]) => void;
  serverType: string;
  setServerType: (type: string) => void;
  addRelay: (relay: string) => Promise<void>;
  removeRelay: (relay: string) => Promise<void>;
  addServer: (server: string) => Promise<void>;
  removeServer: (server: string) => Promise<void>;
};
