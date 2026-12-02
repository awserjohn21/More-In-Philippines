// A guest on a network that allows only website traffic (port 443), such as a strict office or
// hotel Wi-Fi, joins a lawyer's call. Without the relay on 443 the guest sees the room but never
// hears or sees anyone. This runs in the network lab; `up.sh --no-turn-tls` shows the failure.
import { expect, test } from "@playwright/test";
import { startCall } from "./support/call";
import { resetRouters } from "./support/lab";
import { collectPairStats } from "./support/stats";
import { pairTable } from "./support/verdict";

test("a guest on a 443-only network connects through the relay over TLS", async () => {
  await resetRouters();
  const call = await startCall(["h1a", "h5a"], test.info());
  try {
    // ICE tries every path before falling back to TLS on 443; give it the time a person would wait.
    await call.lawyer.page.waitForTimeout(30_000);
    const rows = await collectPairStats(call, 20_000);
    // Attached before asserting, so a failing run still shows what the app told the guest.
    await test.info().attach("pairs.md", { body: pairTable(rows, "Guest on a 443-only network"), contentType: "text/markdown" });
    const guest = rows.find((r) => r.from === "h5a")!;
    expect(guest.path, `guest path (app verdict: ${guest.appVerdict})`).toBe("relay-tls");
    expect(guest.audio.packetsIn, "guest hears the lawyer").toBeGreaterThan(0);
    expect(guest.video.bytesIn, "guest sees the lawyer").toBeGreaterThan(0);
    const lawyer = rows.find((r) => r.from === "h1a")!;
    expect(lawyer.audio.packetsIn, "lawyer hears the guest").toBeGreaterThan(0);
    expect(lawyer.video.bytesIn, "lawyer sees the guest").toBeGreaterThan(0);
  } finally {
    await call.close(test.info());
  }
});
