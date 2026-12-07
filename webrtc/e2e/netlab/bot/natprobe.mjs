// Checks how this lab participant's router really behaves before any call is trusted: which public
// port it gets for two different servers, and whether UDP and TCP 3478/443 get out at all. A router
// that does not match its label makes every later result wrong. This runs at the start of a lab run.
import dgram from "node:dgram";
import net from "node:net";
import { randomBytes } from "node:crypto";

const STUN_A = { host: "203.0.113.20", port: 3478 };
const STUN_B = { host: "203.0.113.21", port: 3478 };
const MAGIC = 0x2112a442;

function bindingRequest() {
  const msg = Buffer.alloc(20);
  msg.writeUInt16BE(0x0001, 0);
  msg.writeUInt16BE(0, 2);
  msg.writeUInt32BE(MAGIC, 4);
  randomBytes(12).copy(msg, 8);
  return msg;
}

function mappedAddress(msg) {
  let off = 20;
  while (off + 4 <= msg.length) {
    const type = msg.readUInt16BE(off);
    const len = msg.readUInt16BE(off + 2);
    if (type === 0x0020) {
      const port = msg.readUInt16BE(off + 6) ^ (MAGIC >>> 16);
      const ip = [0, 1, 2, 3].map((i) => msg[off + 8 + i] ^ ((MAGIC >>> (24 - 8 * i)) & 0xff)).join(".");
      return `${ip}:${port}`;
    }
    off += 4 + len + ((4 - (len % 4)) % 4);
  }
  return null;
}

// Both requests leave from ONE socket: that is what makes the two answers comparable.
function probeUdp() {
  return new Promise((resolve) => {
    const sock = dgram.createSocket("udp4");
    const answers = {};
    let retry;
    const timer = setTimeout(() => done(), 2500);
    const done = () => { clearTimeout(timer); clearTimeout(retry); sock.close(); resolve(answers); };
    const ask = () => { for (const s of [STUN_A, STUN_B]) sock.send(bindingRequest(), s.port, s.host); };
    sock.on("message", (msg, rinfo) => {
      answers[rinfo.address] = mappedAddress(msg);
      if (answers[STUN_A.host] && answers[STUN_B.host]) done();
    });
    sock.bind(0, () => {
      ask();
      // UDP may drop the first packet while the router sets up state; ask once more.
      retry = setTimeout(ask, 500);
    });
  });
}

function tcpOpen(host, port) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port, timeout: 2500 });
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("timeout", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(false));
  });
}

const udp = await probeUdp();
const a = udp[STUN_A.host];
const b = udp[STUN_B.host];
const mapping = !a || !b ? "udp-blocked" : a.split(":")[1] === b.split(":")[1] ? "endpoint-independent" : "endpoint-dependent";
const result = {
  mapping,
  mappedA: a ?? null,
  mappedB: b ?? null,
  tcp3478: await tcpOpen(STUN_A.host, 3478),
  // Caddy, not coturn: 443 must be testable even in the run where the relay has no TLS yet.
  tcp443: await tcpOpen("203.0.113.10", 443),
};
console.log(JSON.stringify(result));
