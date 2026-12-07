// Starts the Chrome a lab participant uses, with a fake camera, microphone and screen, and waits
// for the test runner to drive it. If it fails, the runner reports it cannot reach the bot.
// This runs when the network lab starts; one copy per participant container.
import { chromium } from "playwright-core";

const server = await chromium.launchServer({
  host: "0.0.0.0",
  port: 3000,
  wsPath: "/bot",
  headless: true,
  args: [
    // A moving test pattern and a beep, offered as real devices, with every permission prompt
    // (camera, microphone, screen) answered yes.
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    "--auto-select-desktop-capture-source=Entire screen",
    "--autoplay-policy=no-user-gesture-required",
    "--disable-dev-shm-usage",
    // Lab gap: Chrome hides local addresses behind .local names that do not resolve on a Docker
    // bridge, so two people in one home were routed out and back through their router. Real home
    // networks resolve them, so showing the real address puts that pair back on the LAN.
    "--disable-features=WebRtcHideLocalIpsWithMdns",
    ...(process.env.NETLAB_EXTRA_CHROME_ARGS ? process.env.NETLAB_EXTRA_CHROME_ARGS.split(" ") : []),
  ],
});
console.log(`bot ready: ${server.wsEndpoint()}`);
