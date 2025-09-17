import { SimplePool, Event } from "nostr-tools";
import { useEffect, useRef } from "react";
import { useUserStore } from "../../store/userStore";

export const useFeedSocket = (onNewEvent: (post: Event) => void) => {
    const pubkeyBatchRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        const pool = new SimplePool();
        
        const relays = [
            "wss://search.nos.today",
            "wss://nostr.wine",
            "wss://relay.nostr.band",
            "wss://relay.damus.io"
        ];

        // const allUsers = useUserStore.getState().users;
        const pubkeyBatch = pubkeyBatchRef.current;

        const fetchMetadata = (authors: string[]) => {
            return pool.subscribeMany(relays, [{ kinds: [0], authors, limit: authors.length }], {
                onevent: (metaEvent) => {
                    try {
                        const meta = JSON.parse(metaEvent.content);
                        const userInfo: any = {};
                        // Use NIP-01 standard fields
                        userInfo.displayName = meta.displayName || meta.name || meta.username || "";
                        userInfo.profileUrl = meta.picture || meta.profileUrl || "";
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

        const sub = pool.subscribeMany(relays, [{ kinds: [1], limit: 10, "#t": ["Law"] }], {
            onevent: (event) => {
                const newEvent: Event = JSON.parse(JSON.stringify(event));
                onNewEvent(newEvent);

                // Get fresh state each time
                const currentUsers = useUserStore.getState().users;
                
                if (!(event.pubkey in currentUsers) && !pubkeyBatch.has(event.pubkey)) {
                    pubkeyBatch.add(event.pubkey);

                    // Fetch metadata when we have a batch
                    if (pubkeyBatch.size >= 1) {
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

        // Cleanup function
        return () => {
            console.log("Cleaning up feed socket");
            sub.close();
            pool.close(relays);
            pubkeyBatch.clear();
        };
    }, [onNewEvent]); // Include onNewEvent in dependencies
};