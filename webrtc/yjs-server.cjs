#!/usr/bin/env node
// TLS-enabled y-websocket server. Plain HTTP bin/server.js has no TLS support.
const https = require('https');
const fs = require('fs');
const WebSocket = require('ws');
const { setupWSConnection } = require('y-websocket/bin/utils');

const host = process.env.HOST || '0.0.0.0';
const port = parseInt(process.env.PORT || '1234', 10);
const certFile = process.env.SSL_CERT || './localhost+2.pem';
const keyFile  = process.env.SSL_KEY  || './localhost+2-key.pem';

const server = https.createServer({
  cert: fs.readFileSync(certFile),
  key:  fs.readFileSync(keyFile),
});

const wss = new WebSocket.Server({ noServer: true });
wss.on('connection', setupWSConnection);

server.on('upgrade', (req, socket, head) => {
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

server.listen(port, host, () => {
  console.log(`Yjs WSS server running at wss://${host}:${port}`);
});
