import { create } from "zustand";
import { NostrType } from "./NostrTypes";
import { publishRelayListExt, publishServerListExt } from "../Utils/NostrUtilsExt";
// import { publishRelayList } from "../Utils/NostrUtilsMan";

export const DEFAULT_RELAYS = [
    "wss://relay.damus.io",
    "wss://relay.snort.social",
    "wss://relay.primal.net",
    "wss://nos.lol",
    "wss://nostr.wine",
];

// ✅ Safe JSON array loader that ignores empty arrays.
function loadArray(key: string, fallback: string[] = []) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch { }
    return fallback;
}

/**
 * Zustand store for Nostr network configuration and server selection.
 * Handles persistence of relays and media servers to localStorage.
 */
export const useNostrState = create<
    NostrType
>((set, get) => {

    // 🔥 Load backup relays from localStorage on startup
    const initialRelays = loadArray("relays", DEFAULT_RELAYS);
    const initialServers = loadArray("servers", []); // servers can be empty

    console.log("backupRelays (loaded)", initialRelays);
    console.log("backupServers (loaded)", initialServers);

    return {
        pubkey: null,
        setPubkey: (pk) => set({ pubkey: pk }),

        // 🔥 If no relays in state, initialize with backup relays
        relays: initialRelays,
        servers: initialServers,


        setRelays: (relays) => {
            set({ relays });
            localStorage.setItem("relays", JSON.stringify(relays)); // keep synced
        },

        setServers: (servers) => {
            set({ servers });
            localStorage.setItem("servers", JSON.stringify(servers)); // keep synced
        },

        serverType: localStorage.getItem("serverType") || "s3",

        setServerType: (type: string) => {
            set({ serverType: type });
            localStorage.setItem("serverType", type);
        },

        addRelay: async (relay: string) => {
            const { relays } = get();

            if (!relays.includes(relay)) {
                const updated = [...relays, relay];

                // 🔥 Update state + localStorage
                set({ relays: updated });
                localStorage.setItem("relays", JSON.stringify(updated));

                // Publish relay list to network
                const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
                if (accountInfo.signerType === "nip-07") {
                    await publishRelayListExt(updated);
                } else {
                    const { publishRelayList } = await import("../Utils/NostrUtilsMan");
                    await publishRelayList(accountInfo.nsec, updated);
                }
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
                const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
                if (accountInfo.signerType === "nip-07") {
                    await publishServerListExt(updated);
                } else {
                    const { publishServerList } = await import("../Utils/NostrUtilsMan");
                    await publishServerList(accountInfo.nsec, updated);
                }
            }
        },

        removeRelay: async (relay: string) => {
            const { relays } = get();
            const updated = relays.filter(r => r !== relay);

            // 🔥 Update state + localStorage
            set({ relays: updated });
            localStorage.setItem("relays", JSON.stringify(updated));

            // Publish updated list
            const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
            if (accountInfo.signerType === "nip-07") {
                await publishRelayListExt(updated);
            } else {
                const { publishRelayList } = await import("../Utils/NostrUtilsMan");
                await publishRelayList(accountInfo.nsec, updated);
            }
        },

        removeServer: async (server: string) => {
            const { servers } = get();
            const updated = servers.filter(r => r !== server);

            // 🔥 Update state + localStorage
            set({ servers: updated });
            localStorage.setItem("servers", JSON.stringify(updated));

            // Publish updated list
            const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
            if (accountInfo.signerType === "nip-07") {
                await publishServerListExt(updated);
            } else {
                const { publishServerList } = await import("../Utils/NostrUtilsMan");
                await publishServerList(accountInfo.nsec, updated);
            }
        },
    };
});