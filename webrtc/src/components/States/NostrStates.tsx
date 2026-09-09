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
];

// ✅ Safe JSON array loader that ignores empty arrays.
function loadArray(key: string, fallback: string[] = []) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
        // Malformed cache entry — fall through to the default rather than throwing.
    }
    return fallback;
}

// Retired dev-only local relay (never reachable outside one LAN, and always
// mixed-content-blocked over HTTPS). Matched by host, not full URL: removing it from
// DEFAULT_RELAYS/localStorage doesn't touch a relay list a user already *published* to
// Nostr as a kind 10002/10050 event before the retirement -- MLS chat's own relay
// resolution (`fetchDmRelays` in NostrUtilsGlobal.ts) re-fetches that event fresh from the
// network every time, so the dead relay keeps resurfacing there indefinitely regardless of
// any local cleanup. Confirmed in the wild carrying a *different* scheme than it was ever
// given in source (`wss://192.168.1.216:7777` from a published event vs. `ws://` in every
// git-history occurrence -- likely hand-entered via the relay settings UI during testing),
// so this compares by host:port, not exact string, to catch both.
const RETIRED_RELAY_HOSTS = new Set(["192.168.1.216:7777"]);

function relayHost(url: string): string | null {
    try {
        return new URL(url).host.toLowerCase();
    } catch {
        return null;
    }
}

/** True if `url` points at a relay that's been retired -- used both for the local
 * `localStorage` cleanup below and, more importantly, to filter results fetched fresh from
 * the network (`fetchRTagsForKind` in NostrUtilsGlobal.ts), since a historically-published
 * relay-list event can never be "fixed" retroactively, only superseded. */
export function isRetiredRelay(url: string): boolean {
    const host = relayHost(url);
    return host !== null && RETIRED_RELAY_HOSTS.has(host);
}

function sanitizeRelays(relays: string[]): string[] {
    const cleaned = relays.filter((r) => !isRetiredRelay(r));
    if (cleaned.length !== relays.length) {
        localStorage.setItem("relays", JSON.stringify(cleaned));
    }
    return cleaned;
}

/**
 * Zustand store for Nostr network configuration and server selection.
 * Handles persistence of relays and media servers to localStorage.
 */
export const useNostrState = create<
    NostrType
>((set, get) => {

    // 🔥 Load backup relays from localStorage on startup
    const initialRelays = sanitizeRelays(loadArray("relays", DEFAULT_RELAYS));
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
