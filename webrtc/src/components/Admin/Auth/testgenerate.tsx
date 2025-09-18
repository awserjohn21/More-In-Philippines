import React, { useEffect } from "react";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";

export default function GenerateKey() {
  useEffect(() => {
    const privateKey = generateSecretKey();
    const publicKey = getPublicKey(privateKey);

    const nsec = nip19.nsecEncode(privateKey);
    const npub = nip19.npubEncode(publicKey);

    console.log("nsec", nsec);
    console.log("npub", npub);
  }, []);

  return <div className="p-3">Check console for generated nsec/npub 🔑</div>;
}
