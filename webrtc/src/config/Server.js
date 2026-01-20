import https from "https";
import http from "http";
import fs from "fs";
import WebSocket, { WebSocketServer } from "ws";
// import { createRequire } from "module";
// const require = createRequire(import.meta.url);
// const { setupWSConnection } = require("y-websocket/bin/utils.js");
import { setupWSConnection } from "y-websocket/bin/utils.js";


const port = 1234;  

// const server = https.createServer({
//   key: fs.readFileSync("~/Documents/GitHub/MIL-Online/webrtc/192.168.1.105+1-key.pem"),
//   cert: fs.readFileSync("~/Documents/GitHub/MIL-Online/webrtc/192.168.1.105+1.pem")
// });

const server = http.createServer();

const wss = new WebSocketServer({ server });

wss.on("connection", (ws, req) => {
  setupWSConnection(ws, req);
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Yjs WebSocket server running`);
});
