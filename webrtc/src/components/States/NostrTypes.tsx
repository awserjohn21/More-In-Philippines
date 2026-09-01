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
  /** Reorders `server` to the front of the list and republishes (AD-101 M8). Unlike a hand-rolled
   * `publishServerListExt` call, this branches on signer type the same way `addServer`/`removeServer`
   * already do -- an nsec user (which every MLS chat user is) needs the nsec-signing path, not the
   * NIP-07 one. */
  makeServerPreferred: (server: string) => Promise<void>;
};
