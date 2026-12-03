// Starts a real video call between lab participants the way people do: the lawyer signs in, makes a
// guest link and enters their room, each guest opens the link, knocks and is admitted. If a step
// fails, the test names the bot and the step, such as a knock the lawyer never saw.
// This runs at the start of every network lab call test.
import type { Browser, BrowserContext, Page, TestInfo } from "@playwright/test";
import { e2eEnv } from "../../support/env";
import { loginWithNsec } from "../../support/login";
import { APP_ORIGIN, connectBot, type BotId } from "./lab";

export interface Participant {
  id: BotId;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  consoleLines: string[];
}

export interface Call {
  lawyer: Participant;
  participants: Participant[];
  shareScreen(by: BotId): Promise<void>;
  close(testInfo: TestInfo): Promise<void>;
}

// Runs in each page before the app. Records every peer connection, and which participant each
// one belongs to, read from the call setup messages (an offer or answer carries the remote ICE
// username fragment, and the signaling server stamps it with the sender's id). Doing this outside
// the app keeps the lab from needing any test-only code in the product.
const TAP_SCRIPT = `(() => {
  const w = window;
  w.__netlabPcs = [];
  w.__netlabUfragPeer = {};
  const OrigPc = w.RTCPeerConnection;
  class TappedPc extends OrigPc {
    constructor(...args) { super(...args); w.__netlabPcs.push(this); }
  }
  w.RTCPeerConnection = TappedPc;
  const ufragOf = (sdp) => (/a=ice-ufrag:(\\S+)/.exec(sdp || "") || [])[1];
  const note = (raw, key) => {
    try {
      const m = JSON.parse(raw);
      const sdp = m && m.payload && m.payload.sdp && m.payload.sdp.sdp;
      const u = ufragOf(sdp);
      if (u && m[key]) w.__netlabUfragPeer[u] = m[key];
    } catch (e) { /* not JSON: not a call setup message */ }
  };
  const OrigWs = w.WebSocket;
  class TappedWs extends OrigWs {
    constructor(...args) {
      super(...args);
      this.addEventListener("message", (e) => { if (typeof e.data === "string") note(e.data, "src"); });
    }
    send(data) { if (typeof data === "string") note(data, "dst"); return super.send(data); }
  }
  w.WebSocket = TappedWs;

  // A headless "entire screen" barely changes, so the encoder sent almost no frames and a working
  // share measured 0 fps. A full-HD page that keeps scrolling stands in for the screen; only the
  // capture is fake, the app's share path and the network are real.
  if (navigator.mediaDevices) {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1920;
      canvas.height = 1080;
      const ctx = canvas.getContext("2d");
      let line = 0;
      setInterval(() => {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, 1920, 1080);
        ctx.fillStyle = "#222222";
        ctx.font = "28px serif";
        for (let i = 0; i < 30; i++) ctx.fillText("Clause " + (line + i) + ": the parties agree to the terms set out below.", 120, 60 + i * 34);
        line++;
      }, 100);
      return canvas.captureStream(15);
    };
  }
})();`;

async function openParticipant(id: BotId, testInfo: TestInfo): Promise<Participant> {
  const browser = await connectBot(id);
  const context = await browser.newContext({
    baseURL: APP_ORIGIN,
    ignoreHTTPSErrors: true,
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: testInfo.outputPath(`video-${id}`), size: { width: 640, height: 360 } },
  });
  await context.addInitScript(TAP_SCRIPT);
  const page = await context.newPage();
  // Kept for the report rather than printed: the lab has no internet on purpose, so the page's
  // public Nostr relays fail by the dozen and would bury the test progress in the terminal.
  const consoleLines: string[] = [];
  page.on("console", (m) => {
    if (m.type() !== "error" && m.type() !== "warning") return;
    // Socket URLs carry the access token in their query string.
    consoleLines.push(`${new Date().toISOString()} ${m.type()} ${m.text().replace(/token=[^&\s'"]+/g, "token=…")}`);
  });
  return { id, browser, context, page, consoleLines };
}

async function waitInRoom(p: Participant): Promise<void> {
  await p.page.waitForFunction(() => typeof (window as unknown as { __videoDiagJson?: unknown }).__videoDiagJson === "function", undefined, {
    timeout: 60_000,
  });
}

// Saves what each participant's page said and showed, then lets go of its browser. Runs on a
// normal close and when setup fails halfway, so a failed join still leaves its evidence.
async function releaseParticipants(participants: Participant[], info: TestInfo): Promise<void> {
  for (const p of participants) {
    await info.attach(`${p.id}-console.txt`, { body: p.consoleLines.join("\n") || "(nothing)", contentType: "text/plain" });
    try {
      await info.attach(`${p.id}-last-screen.png`, { body: await p.page.screenshot(), contentType: "image/png" });
    } catch { /* a crashed page has no screen to keep */ }
    const video = p.page.video();
    await p.context.close().catch(() => undefined);
    if (video) {
      const file = info.outputPath(`${p.id}.webm`);
      await video.saveAs(file).then(() => info.attach(`${p.id}.webm`, { path: file, contentType: "video/webm" })).catch(() => undefined);
    }
    await p.browser.close().catch(() => undefined);
  }
}

/** `bots[0]` is the lawyer whose room the call happens in. */
export async function startCall(
  bots: BotId[],
  testInfo: TestInfo,
  opts: { screenShareBy?: BotId } = {},
): Promise<Call> {
  const env = e2eEnv();
  const participants: Participant[] = [];
  // The app keeps its access token in memory only, so the lawyer's own signed-in requests are
  // the one place to read it from for the guest-link calls.
  let bearer: string | null = null;
  let link: { id: number; path: string } | null = null;
  // Closing the link signs every guest out and removes their throwaway accounts.
  const revokeLink = async (lawyer: Participant) => {
    if (!link) return;
    await lawyer.context.request
      .delete(`/backend/api/guest_links/${link.id}`, { headers: { authorization: bearer ?? "" } })
      .catch(() => undefined);
  };

  try {
    const lawyer = await openParticipant(bots[0], testInfo);
    participants.push(lawyer);
    lawyer.page.on("request", (r) => {
      const auth = r.headers()["authorization"];
      if (auth?.startsWith("Bearer ") && r.url().includes("/backend/")) bearer = auth;
    });
    await loginWithNsec(lawyer.page, env.lawyerNsec);
    await lawyer.page.goto(`/session/${env.lawyerId}?role=admin`);
    await waitInRoom(lawyer);
    const deadline = Date.now() + 20_000;
    while (!bearer && Date.now() < deadline) await lawyer.page.waitForTimeout(250);
    if (!bearer) throw new Error(`[${lawyer.id}] never saw the lawyer's access token after sign-in`);

    const res = await lawyer.context.request.post("/backend/api/guest_links", {
      headers: { authorization: bearer },
      data: { expires_in_hours: 1 },
    });
    if (!res.ok()) throw new Error(`[${lawyer.id}] guest link refused: ${res.status()} ${await res.text()}`);
    link = (await res.json()) as { id: number; path: string };

    for (const id of bots.slice(1)) {
      const guest = await openParticipant(id, testInfo);
      participants.push(guest);
      await guest.page.goto(link.path);
      await guest.page.getByLabel("Your name").fill(`bot ${id}`);
      await guest.page.getByRole("button", { name: "Join and knock" }).click();
      const card = lawyer.page.locator("div").filter({ hasText: `bot ${id}` }).filter({ has: lawyer.page.getByRole("button", { name: "Admit" }) }).last();
      await card.getByRole("button", { name: "Admit" }).click({ timeout: 60_000 });
      // The call component is already mounted in the lobby, so being in the room is the lobby going away.
      await guest.page.getByText("Waiting for admission").waitFor({ state: "hidden", timeout: 60_000 });
      await waitInRoom(guest);
      // Guest sign-ins share a per-address limit of 10 per 2 s, and behind the lab's Caddy every
      // bot may count as one address.
      await guest.page.waitForTimeout(1_000);
    }
  } catch (err) {
    if (participants[0]) await revokeLink(participants[0]);
    await releaseParticipants(participants, testInfo);
    throw err;
  }

  const lawyer = participants[0];
  const call: Call = {
    lawyer,
    participants,
    async shareScreen(by) {
      const p = participants.find((x) => x.id === by);
      if (!p) throw new Error(`${by} is not in this call`);
      await p.page.getByRole("button", { name: "Share screen or present a document" }).click();
      const menuItem = p.page.getByRole("menuitem", { name: "Share your screen" });
      if (await menuItem.isVisible().catch(() => false)) await menuItem.click();
      await p.page.getByRole("button", { name: "Screen only" }).click();
      await p.page.getByRole("button", { name: "Stop sharing" }).waitFor({ timeout: 20_000 });
    },
    async close(info) {
      await revokeLink(lawyer);
      await releaseParticipants(participants, info);
    },
  };

  if (opts.screenShareBy) await call.shareScreen(opts.screenShareBy);
  return call;
}
