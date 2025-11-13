import {create} from "zustand";
import { NostrType } from "./NostrTypes";


export const useNostrState = create<NostrType>((set) => ({
    pubkey: null,
    setPubkey: (pk: string | null) => set({ pubkey: pk }),
    relays: [
        // "wss://relay.damus.io",
        // "wss://relay.primal.net",
        // "wss://relay.nostriot.com",
        // "wss://purplepag.es",
        // "wss://nos.lol",
        // "wss://relay.snort.social",
        // "wss://nostr.wine",
        // "wss://relay.nostr.net"
    ],
    setRelays: (relays: string[]) => set({ relays }),
  }));