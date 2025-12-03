import {
  SimplePool,
  getPublicKey,
  finalizeEvent,
  nip19,
  nip44
} from "nostr-tools";

function randomNow() {
  return Math.floor(Date.now() / 1000);
}

export async function sendNip17DM({
  relays,
  senderNsec,
  recipientNpub,
  message
}: {
  relays: string[];
  senderNsec: string;
  recipientNpub: string;
  message: string;
}) {
  const pool = new SimplePool();

  // Decode sender nsec to private key
  const { type, data } = nip19.decode(senderNsec);
  if (type !== "nsec") throw new Error("Invalid nsec key format");
  const senderPrivateKey = data as Uint8Array;
  const senderPubkey = getPublicKey(senderPrivateKey);

  // Decode recipient npub to public key
  const recipientDecoded = nip19.decode(recipientNpub);
  if (recipientDecoded.type !== "npub") throw new Error("Invalid npub key format");
  const recipientPubkey = recipientDecoded.data as string;

  // Encrypt the message using NIP-44 conversation key
  const conversationKey = nip44.getConversationKey(senderPrivateKey, recipientPubkey);
  const encryptedMessage = nip44.encrypt(message, conversationKey);

  // Create kind 14 event with encrypted content
  const event = {
    kind: 14,
    pubkey: senderPubkey,
    content: encryptedMessage,
    created_at: randomNow(),
    tags: [["p", recipientPubkey]]
  };

  const signedEvent = finalizeEvent(event, senderPrivateKey);

  // Publish directly
  await pool.publish(relays, signedEvent);

  console.log("Encrypted kind 14 DM sent successfully");
}
