import {
  SimplePool,
  getPublicKey,
  finalizeEvent,
  nip19,
  nip04
} from "nostr-tools";

/** Sends a NIP-04 encrypted direct message. */
export async function sendNip04DM({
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

  // Decode nsec to private key
  const { type, data } = nip19.decode(senderNsec)
  if (type !== "nsec") {
    throw new Error("Invalid nsec key format");
  }
  const pubkey = getPublicKey(data);

  // Decode npub to raw pubkey
  const recipientDecoded = nip19.decode(recipientNpub).data as string;

  // Encrypt with NIP-04
  const encrypted = await nip04.encrypt(
    data,
    recipientDecoded,
    message
  );

  const event = {
    kind: 4,
    pubkey,
    content: encrypted,
    created_at: Math.floor(Date.now() / 1000),
    tags: [["p", recipientDecoded]]
  };

  const signedEvent = finalizeEvent(event, data);

  await pool.publish(relays, signedEvent);
}
