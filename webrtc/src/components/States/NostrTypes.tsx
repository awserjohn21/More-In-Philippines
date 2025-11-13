export type NostrType = {
    pubkey: string | null;
    setPubkey: (pk: string | null) => void;
    relays: string[];
    setRelays: (relays: string[]) => void;
}