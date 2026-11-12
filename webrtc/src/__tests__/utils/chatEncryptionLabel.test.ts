import { chatEncryptionLabel } from "../../components/Utils/chatEncryptionLabel";

describe("chatEncryptionLabel", () => {
  it.each(["mls", "nostr"] as const)("claims end-to-end only for %s", (transport) => {
    const label = chatEncryptionLabel(transport);
    expect(label.chip).toBe("END-TO-END ENCRYPTED");
    expect(label.caption).not.toMatch(/at rest/i);
    expect(label.caption).not.toMatch(/vision\s?drafter/i);
  });

  it("says encrypted at rest only for the websocket transport, where the server holds the key", () => {
    const label = chatEncryptionLabel("websocket");
    expect(label.chip).toBe("ENCRYPTED AT REST");
    expect(label.caption).toMatch(/at rest/i);
    expect(label.caption).not.toMatch(/end-to-end/i);
  });
});
