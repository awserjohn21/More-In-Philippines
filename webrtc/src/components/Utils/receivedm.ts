import {
  Relay,
  getPublicKey,
  nip19,
  nip44,
  type Event
} from "nostr-tools";

interface DecryptedMessage {
  id: string;
  content: string;
  created_at: number;
  sender: string;
}

function tryParseJSON<T>(str: string): T | null {
  try {
    return JSON.parse(str) as T;
  } catch {
    return null;
  }
}

export function subscribeToNip17DMs({
  relays,
  userNsec,
  onMessage
}: {
  relays: string[];
  userNsec: string;
  onMessage: (message: DecryptedMessage) => void;
}) {
  const { type, data } = nip19.decode(userNsec);
  if (type !== "nsec") throw new Error("Invalid nsec key format");
  const privateKey = data as Uint8Array;
  const userPubkey = getPublicKey(privateKey);

  const filter = {
    kinds: [14],
    "#p": [userPubkey],
    since: Math.floor(Date.now() / 1000) - 86400
  };

  console.log("Subscribe filter:", JSON.stringify(filter, null, 2));

  const relayConnections: Relay[] = [];
  const subs: any[] = [];

  relays.forEach(async (relayUrl) => {
    try {
      const relay = await Relay.connect(relayUrl);
      relayConnections.push(relay);

      const sub = relay.subscribe([filter], {
        async onevent(event: Event) {
          try {
            console.log("📨 Received gift wrap event:", event.id);

            const conversationKey = nip44.getConversationKey(privateKey, event.pubkey);
            const decryptedSeal = nip44.decrypt(event.content, conversationKey);

            console.log("🔓 Decrypted seal:", decryptedSeal);

            const sealEvent = tryParseJSON<Event>(decryptedSeal);

            if (!sealEvent) {
              // Plain text message
              onMessage({
                id: event.id,
                content: decryptedSeal,
                created_at: event.created_at,
                sender: event.pubkey
              });
              return;
            }

            const messageKey = nip44.getConversationKey(privateKey, sealEvent.pubkey);
            const decryptedRumor = nip44.decrypt(sealEvent.content, messageKey);
            const rumorEvent = tryParseJSON<Event>(decryptedRumor);

            if (rumorEvent) {
              onMessage({
                id: event.id,
                content: rumorEvent.content,
                created_at: rumorEvent.created_at,
                sender: sealEvent.pubkey
              });
            } else {
              // If rumor is plain text
              onMessage({
                id: event.id,
                content: decryptedRumor,
                created_at: sealEvent.created_at || event.created_at,
                sender: sealEvent.pubkey
              });
            }
          } catch (error) {
            console.error("Failed to decrypt message:", error);
          }
        },
        oneose() {
          console.log(`Initial messages loaded from ${relayUrl}`);
        }
      });

      subs.push(sub);
    } catch (error) {
      console.error(`Failed to connect to ${relayUrl}:`, error);
    }
  });

  return () => {
    subs.forEach(sub => sub.close());
    relayConnections.forEach(relay => relay.close());
  };
}

export async function fetchHistoricalDMs({
  relays,
  userNsec,
  lawyerNpub,
  limit = 50
}: {
  relays: string[];
  userNsec: string;
  lawyerNpub: string;
  limit?: number;
}): Promise<DecryptedMessage[]> {
  const { type: nsecType, data: nsecData } = nip19.decode(userNsec);
  if (nsecType !== "nsec") throw new Error("Invalid nsec key format");
  const privateKey = nsecData as Uint8Array;
  const userPubkey = getPublicKey(privateKey);

  const { type: npubType, data: npubData } = nip19.decode(lawyerNpub);
  if (npubType !== "npub") throw new Error("Invalid npub key format");
  const lawyerPubkey = npubData as string;

  const messages: DecryptedMessage[] = [];
  const filter = { kinds: [14], "#p": [userPubkey], limit: limit * 2 };

  console.log("Query filter:", JSON.stringify(filter, null, 2));

  for (const relayUrl of relays) {
    try {
      const relay = await Relay.connect(relayUrl);
      const events: Event[] = [];

      const sub = relay.subscribe([filter], {
        onevent(event: Event) {
          events.push(event);
        },
        oneose() {
          sub.close();
        }
      });

      await new Promise(resolve => setTimeout(resolve, 3000));

      for (const event of events) {
        try {
          const conversationKey = nip44.getConversationKey(privateKey, event.pubkey);
          const decryptedSeal = nip44.decrypt(event.content, conversationKey);
          const sealEvent = tryParseJSON<Event>(decryptedSeal);

          if (!sealEvent) {
            messages.push({
              id: event.id,
              content: decryptedSeal,
              created_at: event.created_at,
              sender: event.pubkey
            });
            continue;
          }

          if (sealEvent.pubkey === lawyerPubkey) {
            const messageKey = nip44.getConversationKey(privateKey, sealEvent.pubkey);
            const decryptedRumor = nip44.decrypt(sealEvent.content, messageKey);
            const rumorEvent = tryParseJSON<Event>(decryptedRumor);

            if (rumorEvent) {
              messages.push({
                id: event.id,
                content: rumorEvent.content,
                created_at: rumorEvent.created_at,
                sender: sealEvent.pubkey
              });
            } else {
              messages.push({
                id: event.id,
                content: decryptedRumor,
                created_at: sealEvent.created_at || event.created_at,
                sender: sealEvent.pubkey
              });
            }
          }
        } catch (error) {
          console.error("Failed to decrypt message:", error);
        }
      }

      await relay.close();
    } catch (error) {
      console.error(`Failed to query ${relayUrl}:`, error);
    }
  }

  const uniqueMessages = messages.filter((msg, index, self) => 
    index === self.findIndex(m => m.id === msg.id)
  );
  uniqueMessages.sort((a, b) => a.created_at - b.created_at);

  return uniqueMessages.slice(0, limit);
}
