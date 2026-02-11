// peer-server.js
import { PeerServer } from "peer";
import fs from "fs";

// const key = fs.readFileSync("~/Desktop/webrtc-test-branch/MIL-Online/webrtc/localhost+2-key.pem");
// const cert = fs.readFileSync("~/Desktop/webrtc-test-branch/MIL-Online/webrtc/localhost+2.pem");

const peerServer = PeerServer({
  port: 9000,
  path: "/peerjs",
  // ssl: { key, cert },
});

console.log("✅ Secure PeerJS running");
