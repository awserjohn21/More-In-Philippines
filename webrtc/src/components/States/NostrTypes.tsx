export type NostrType = {
    pubkey: string | null;
    setPubkey: (pk: string | null) => void;
  
    relays: string[];
    setRelays: (relays: string[]) => void;

    servers: string[];
    setServers: (servers: string[]) => void;
  
    addRelay: (relay: string, sk: string) => Promise<void>;
    removeRelay: (relay: string, sk: string) => Promise<void>;

    addServer: (server: string, sk: string) => Promise<void>;
    removeServer: (server: string, sk: string) => Promise<void>;
  };
  