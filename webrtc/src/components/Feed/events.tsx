import { SimplePool, Event } from "nostr-tools";
import { useEffect, useRef } from "react";
import { useUserStore } from "../States/FeedStates";
import { rankRelays } from "../Utils/relayScoring";
import type { UserInfo } from "../States/FeedTypes";
// The kind-0 shape, plus the two non-standard aliases this reader also accepts.
import type { Metadata } from "../Utils/NostrUtilsGlobal";

// A public feed benefits from breadth (more distinct relays = more content
// diversity), unlike a latency-sensitive 1:1 handshake, so this asks for more
// than rankRelays' default of 3 fastest-reachable relays.
const FEED_RELAY_COUNT = 8;

/** Subscribes to kind-1 notes from relays, fetches author metadata, and calls onNewEvent for each note. */
export const useFeedSocket = (onNewEvent: (post: Event) => void) => {
    const pubkeyBatchRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        let cancelled = false;
        const pool = new SimplePool();

        // const relays = [
        //     "wss://search.nos.today",
        //     "wss://nostr.wine",
        //     "wss://relay.nostr.band",
        //     "wss://relay.damus.io",
        //     "wss://relay.primal.net"
        // ];
        const relays = [
            "wss://relay.damus.io",
            "wss://eden.nostr.land",
            "wss://nos.lol",
            "wss://snort.social",
            "wss://relay.current.fyi",
            "wss://brb.io",
            "wss://nostr.orangepill.dev",
            "wss://nostr.wine",
            "wss://nostr.bitcoiner.social",
            "wss://relay.nostr.info",
            "wss://bostr.bitcointxoko.com",
            "wss://feeds.nostr.band",
            "wss://relays.diggoo.com",
            "wss://relay.snort.social",
            "wss://nostr.net",
            "wss://relay.nostr.net",
            "wss://nos.lol",
            "wss://nostr.oxtr.dev",
            "wss://purplerelay.com",
            "wss://relay.spore.ws",
        ];

        // const allUsers = useUserStore.getState().users;
        const pubkeyBatch = pubkeyBatchRef.current;
        let rankedRelays = relays;

        /** Subscribes for kind-0 for given authors and updates user store with displayName/profileUrl. */
        const fetchMetadata = (authors: string[]) => {
            return pool.subscribeMany(rankedRelays, { kinds: [0], authors, limit: authors.length }, {
                onevent: (metaEvent) => {
                    try {
                        const meta: Metadata & { username?: string; profileUrl?: string } =
                            JSON.parse(metaEvent.content);
                        // Built in one go rather than mutated field by field, so the type is the
                        // store's own `UserInfo` instead of an empty object widened to fit.
                        const userInfo: UserInfo = {
                            // Use NIP-01 standard fields
                            displayName: meta.displayName || meta.name || meta.username || "",
                            profileUrl: meta.picture || meta.profileUrl || "",
                        };
                        if (userInfo.displayName || userInfo.profileUrl) {
                            console.log("Setting user:", metaEvent.pubkey, userInfo);
                            useUserStore.getState().setUser(metaEvent.pubkey, userInfo);
                        }
                    } catch (error) {
                        console.error("Error parsing metadata:", error);
                    }
                },
                oneose: () => {
                    console.log("Metadata subscription closed");
                }
            });
        };

        const queryParams = {
            kinds: [1],
            limit: 50,
            // "#t": ["Bitcoin"],
            "#t": ["PhilippineLaw", "philippinelaw", "Philippinelaw", "philippineLaw"]
            // "#t": ["Law"]
        };

        let sub: ReturnType<typeof pool.subscribeMany> | null = null;

        const start = async () => {
            // Rank to the fastest reachable relays; a dead relay (e.g.
            // relay.nostr.band) scores Infinity and is dropped.
            rankedRelays = await rankRelays(pool, relays, FEED_RELAY_COUNT);
            if (cancelled) return;

            sub = pool.subscribeMany(rankedRelays, queryParams, {
                onevent: (event) => {
                    const newEvent: Event = JSON.parse(JSON.stringify(event));
                    onNewEvent(newEvent);

                    // Get fresh state each time
                    const currentUsers = useUserStore.getState().users;

                    if (!(event.pubkey in currentUsers) && !pubkeyBatch.has(event.pubkey)) {
                        pubkeyBatch.add(event.pubkey);

                        // Fetch metadata when we have a batch
                        if (pubkeyBatch.size >= 5) {
                            const authors = Array.from(pubkeyBatch);
                            pubkeyBatch.clear();

                            const metadataSub = fetchMetadata(authors);
                            // Auto-close metadata subscription after a timeout
                            setTimeout(() => {
                                metadataSub.close();
                            }, 10000); // 10 second timeout
                        }
                    }
                },
                oneose: () => {
                    console.log("Initial feed loaded");

                    // Fetch metadata for any remaining pubkeys
                    if (pubkeyBatch.size > 0) {
                        const authors = Array.from(pubkeyBatch);
                        pubkeyBatch.clear();

                        const metadataSub = fetchMetadata(authors);
                        setTimeout(() => {
                            metadataSub.close();
                        }, 10000);
                    }
                }
            });
        };
        start();

        // Cleanup function
        return () => {
            console.log("Cleaning up feed socket");
            cancelled = true;
            sub?.close();
            pool.close(rankedRelays);
            pubkeyBatch.clear();
        };
    }, [onNewEvent]); // Include onNewEvent in dependencies
};