import { Relay, getPublicKey, nip19, nip04, type Event } from "nostr-tools";
import type { Filter } from "nostr-tools";

export interface DecryptedMessage {
  id: string;
  content: string;
  created_at: number;
  sender: string;
  isMe: boolean;
}

function tryParseJSON<T>(str: string): T | null {
  try {
    return JSON.parse(str) as T;
  } catch {
    return null;
  }
}

// ---------------------- Subscribe to new messages ----------------------
export function subscribeToNip04DMs({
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
    kinds: [4],
    "#p": [userPubkey],
    since: Math.floor(Date.now() / 1000) - 86400,
  };

  const relayConnections: Relay[] = [];
  const subs: any[] = [];

  relays.forEach(async (relayUrl) => {
    try {
      const relay = await Relay.connect(relayUrl);
      relayConnections.push(relay);

      const sub = relay.subscribe([filter], {
        onevent(event: Event) {
          try {
            const isMe = event.pubkey === userPubkey;

            // ---------------------- SINGLE DECRYPTION ----------------------
            const decrypted = nip04.decrypt(privateKey, event.pubkey, event.content);
 
            onMessage({
              id: event.id,
              content: decrypted,
              created_at: event.created_at,
              sender: event.pubkey,
              isMe,
            });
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
    subs.forEach((sub) => sub.close());
    relayConnections.forEach((relay) => relay.close());
  };
}

// ---------------------- Fetch historical messages ----------------------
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

  const filters: Filter[] = [
    { kinds: [4], "#p": [userPubkey], limit },               // messages sent to me
    { kinds: [4], authors: [userPubkey], "#p": [lawyerPubkey], limit } // messages I sent
  ];

  for (const relayUrl of relays) {
    try {
      const relay = await Relay.connect(relayUrl);
      const events: Event[] = [];

      const sub = relay.subscribe(filters, {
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
          const isSentByMe = event.pubkey === userPubkey;
          const partnerKey = isSentByMe
            ? event.tags.find(t => t[0] === "p")?.[1]
            : event.pubkey;

          if (!partnerKey) continue;

          const decrypted = nip04.decrypt(privateKey, partnerKey, event.content);

          messages.push({
            id: event.id,
            content: decrypted,
            created_at: event.created_at,
            sender: event.pubkey,
            isMe: isSentByMe
          });
        } catch (e) {
          console.warn("Skipping corrupted message", event.id, e);
        }
      }

      await relay.close();
    } catch (error) {
      console.error(`Failed to query ${relayUrl}:`, error);
    }
  }

  // Remove duplicates and sort by time
  const uniqueMessages = messages.filter((msg, index, self) =>
    index === self.findIndex(m => m.id === msg.id)
  );
  uniqueMessages.sort((a, b) => a.created_at - b.created_at);

  return uniqueMessages.slice(0, limit);
}
