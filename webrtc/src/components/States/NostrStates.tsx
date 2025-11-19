import {create} from "zustand";
import { NostrType } from "./NostrTypes";
import { publishRelayList } from "../Utils/NostrUtils";


export const useNostrState = create<NostrType & {
    addRelay: (relay: string) => void;
    removeRelay: (relay: string) => void;
    }>((set, get) => {

    // 🔥 Load backup relays from localStorage on startup
    const backupRelays: string[] = JSON.parse(localStorage.getItem("relays") || "[]");

    return {
        pubkey: null,
        setPubkey: (pk) => set({ pubkey: pk }),

        // 🔥 If no relays in state, initialize with backup relays
        relays: backupRelays,

        setRelays: (relays) => {
        set({ relays });
        localStorage.setItem("relays", JSON.stringify(relays)); // keep synced
        },

        addRelay: async (relay: string) => {
        const { relays } = get();

        if (!relays.includes(relay)) {
            const updated = [...relays, relay];

            // 🔥 Update state + localStorage
            set({ relays: updated });
            localStorage.setItem("relays", JSON.stringify(updated));

            // Publish relay list to network
            await publishRelayList(updated);
        }
        },

        removeRelay: async (relay: string) => {
        const { relays } = get();
        const updated = relays.filter(r => r !== relay);

        // 🔥 Update state + localStorage
        set({ relays: updated });
        localStorage.setItem("relays", JSON.stringify(updated));

        // Publish updated list
        await publishRelayList(updated);
        }
    };
    });