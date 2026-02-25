import { sendNip17DM } from "./senddm";

/**
 * Test function to simulate receiving a message
 * This sends a message FROM the lawyer TO you
 * 
 * Usage in browser console:
 * import { testReceiveMessage } from './testReceiveDM';
 * testReceiveMessage("lawyerNsec...", "yourNpub...", "Test message from lawyer!");
 */
export async function testReceiveMessage({
  relays,
  lawyerNsec,
  yourNpub,
  message
}: {
  relays: string[];
  lawyerNsec: string;
  yourNpub: string;
  message: string;
}) {
  console.log("🧪 Sending test message from lawyer to you...");
  
  try {
    await sendNip17DM({
      relays,
      senderNsec: lawyerNsec, // Lawyer sends
      recipientNpub: yourNpub, // You receive
      message
    });
    
    console.log("✅ Test message sent! It should appear in your chat within a few seconds.");
  } catch (error) {
    console.error("❌ Failed to send test message:", error);
  }
}

/**
 * Quick test function that you can call from browser console
 * Just replace the keys with actual values
 */
export function quickTest() {
  const RELAYS = [
    "wss://relay.damus.io",
    "wss://relay.nostr.band",
    "wss://nos.lol",
  ];
  
  // You need to replace these with actual keys for testing
  const lawyerNsec = "nsec18yf9p8unzkmyr7lwrc0ra0l8gs0lgz26dult5zljhhxhllh5x46svvmlru"; // Lawyer's private key
  const yourNpub = "npub18ck0u2alggwhmjsx3a9q92g3xcldek676y9cs7654gwpjqg0fuussee7v3";   // Your public key
  
  testReceiveMessage({
    relays: RELAYS,
    lawyerNsec,
    yourNpub,
    message: "Hello! This is a test message from your lawyer."
  });
}

// For easy testing in console
(window as any).testReceiveMessage = testReceiveMessage;
(window as any).quickTest = quickTest;``