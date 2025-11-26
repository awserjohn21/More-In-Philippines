import {create} from "zustand";
import { NostrType } from "./NostrTypes";
import { publishRelayList, publishServerList } from "../Utils/NostrUtils";


export const useNostrState = create<NostrType & {
    addRelay: (relay: string) => void;
    removeRelay: (relay: string) => void;
    addServer: (servers: string) => void;
    removeServer: (servers: string) => void;
    }>((set, get) => {

    // 🔥 Load backup relays from localStorage on startup
    const backupRelays: string[] = JSON.parse(localStorage.getItem("relays") || "[]");
    const backupServers: string[] = JSON.parse(localStorage.getItem("servers") || "[]" )

    return {
        pubkey: null,
        setPubkey: (pk) => set({ pubkey: pk }),

        // 🔥 If no relays in state, initialize with backup relays
        relays: backupRelays,
        servers: backupServers,

        setRelays: (relays) => {
        set({ relays });
        localStorage.setItem("relays", JSON.stringify(relays)); // keep synced
        },

        setServers: (servers) => {
            set({ servers });
            localStorage.setItem("servers", JSON.stringify(servers)); // keep synced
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

        addServer: async (server: string) => {
            const { servers } = get();
    
            if (!servers.includes(server)) {
                const updated = [...servers, server];
    
                // 🔥 Update state + localStorage
                set({ servers: updated });
                localStorage.setItem("servers", JSON.stringify(updated));
    
                // Publish relay list to network
                await publishServerList(updated);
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
        },

        removeServer: async (server: string) => {
            const { servers } = get();
            const updated = servers.filter(r => r !== server);
    
            // 🔥 Update state + localStorage
            set({ servers: updated });
            localStorage.setItem("servers", JSON.stringify(updated));
    
            // Publish updated list
            await publishServerList(updated);
        },
    };
    });