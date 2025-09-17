// peer-server.js
import { PeerServer } from "peer";
import fs from "fs";

const key = fs.readFileSync("~/Documents/GitHub/MIL-Online/webrtc/192.168.1.105+1-key.pem");
const cert = fs.readFileSync("~/Documents/GitHub/MIL-Online/webrtc/192.168.1.105+1.pem");

const peerServer = PeerServer({
  port: 9000,
  path: "/peerjs",
  // ssl: { key, cert },
});

console.log("✅ Secure PeerJS running");
