import { create } from "zustand";
import { NostrType } from "./NostrTypes";
import { publishRelayListExt, publishServerListExt, publishDmRelayListExt } from "../Utils/NostrUtilsExt";
import { getNamespacedAccountInfo } from "../Utils/AuthContext";
// import { publishRelayList } from "../Utils/NostrUtilsMan";

export const DEFAULT_RELAYS = [
    "wss://relay.damus.io",
    "wss://relay.snort.social",
    "wss://relay.primal.net",
    "wss://nos.lol",
    "wss://relay.nostr.band",
    "ws://192.168.1.216:7777",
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

        serverType: localStorage.getItem("serverType") || "blossom",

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
                const accountInfo = getNamespacedAccountInfo();
                if (accountInfo.signerType === "nip-07") {
                    await publishRelayListExt(updated);
                    // Also advertise as a DM relay list (kind 10050, NIP-17) —
                    // defaults to the same relays until the app has a reason to split them.
                    await publishDmRelayListExt(updated);
                } else {
                    const { publishRelayList, publishDmRelayList } = await import("../Utils/NostrUtilsMan");
                    await publishRelayList(accountInfo.nsec as string, updated);
                    await publishDmRelayList(accountInfo.nsec as string, updated);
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
                const accountInfo = getNamespacedAccountInfo();
                if (accountInfo.signerType === "nip-07") {
                    await publishServerListExt(updated);
                } else {
                    const { publishServerList } = await import("../Utils/NostrUtilsMan");
                    await publishServerList(accountInfo.nsec as string, updated);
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
            const accountInfo = getNamespacedAccountInfo();
            if (accountInfo.signerType === "nip-07") {
                await publishRelayListExt(updated);
                await publishDmRelayListExt(updated);
            } else {
                const { publishRelayList, publishDmRelayList } = await import("../Utils/NostrUtilsMan");
                await publishRelayList(accountInfo.nsec as string, updated);
                await publishDmRelayList(accountInfo.nsec as string, updated);
            }
        },

        removeServer: async (server: string) => {
            const { servers } = get();
            const updated = servers.filter(r => r !== server);

            // 🔥 Update state + localStorage
            set({ servers: updated });
            localStorage.setItem("servers", JSON.stringify(updated));

            // Publish updated list
            const accountInfo = getNamespacedAccountInfo();
            if (accountInfo.signerType === "nip-07") {
                await publishServerListExt(updated);
            } else {
                const { publishServerList } = await import("../Utils/NostrUtilsMan");
                await publishServerList(accountInfo.nsec as string, updated);
            }
        },

        makeServerPreferred: async (server: string) => {
            const { servers } = get();
            const updated = [server, ...servers.filter((s) => s !== server)];

            set({ servers: updated });
            localStorage.setItem("servers", JSON.stringify(updated));

            // Same signer-type branch as addServer/removeServer -- the bug this fixes (AD-101
            // M8) was this action calling the NIP-07-only publish path unconditionally, which
            // silently did nothing for an nsec user. MLS chat requires nsec login, so every
            // chat user hit this.
            const accountInfo = getNamespacedAccountInfo();
            if (accountInfo.signerType === "nip-07") {
                await publishServerListExt(updated);
            } else {
                const { publishServerList } = await import("../Utils/NostrUtilsMan");
                await publishServerList(accountInfo.nsec as string, updated);
            }
        },
    };
});
