import { buildChatTranscript, transcriptFileName } from "../../components/Utils/chatTranscript";

/** Fixed instant so the formatted stamps are stable regardless of when the suite runs. */
const EXPORTED_AT = new Date(2026, 8, 22, 14, 3, 7); // 2026-09-22 14:03:07 local
const META = { room: "room-abc", transport: "mls" as const, exportedAt: EXPORTED_AT };

describe("buildChatTranscript", () => {
  it("names the exporter rather than writing 'You', so the record stands alone", () => {
    const out = buildChatTranscript(
      [
        { sender: "Atty. Reyes", text: "I advise against settling.", at: new Date(2026, 8, 22, 14, 1, 0).getTime() },
        { sender: "Maria Santos", text: "Understood.", at: new Date(2026, 8, 22, 14, 2, 0).getTime() },
      ],
      META,
    );
    expect(out).toContain("Atty. Reyes:");
    expect(out).toContain("Maria Santos:");
    expect(out).not.toMatch(/^\s*You:/m);
  });

  it("marks the transcript privileged and says it cannot be regenerated", () => {
    const out = buildChatTranscript([{ sender: "A", text: "hi" }], META);
    expect(out).toContain("PRIVILEGED & CONFIDENTIAL");
    expect(out).toContain("cannot be regenerated later");
  });

  it("states which transport was in use, so the encryption claim is not overstated", () => {
    expect(buildChatTranscript([], META)).toContain("MLS — end-to-end encrypted");
    expect(buildChatTranscript([], { ...META, transport: "yjs" })).toContain("transport-encrypted (TLS) only");
  });

  it("indents continuation lines so one multi-line message is not read as several", () => {
    const out = buildChatTranscript([{ sender: "A", text: "first\nsecond" }], META);
    expect(out).toContain("A:\n    first\n    second");
  });

  it("normalizes CRLF, which a pasted Windows message carries", () => {
    const out = buildChatTranscript([{ sender: "A", text: "one\r\ntwo" }], META);
    expect(out).not.toContain("\r");
    expect(out).toContain("    one\n    two");
  });

  it("omits the stamp for a message with no usable timestamp, keeping the line", () => {
    const out = buildChatTranscript([{ sender: "A", text: "no clock" }], META);
    expect(out).toContain("A:\n    no clock");
    expect(out).not.toContain("[??");
  });

  it("says so plainly when the session had no messages", () => {
    const out = buildChatTranscript([], META);
    expect(out).toContain("Messages:   0");
    expect(out).toContain("(No messages were sent in this session.)");
  });

  it("counts messages in the header", () => {
    const out = buildChatTranscript([{ sender: "A", text: "1" }, { sender: "B", text: "2" }], META);
    expect(out).toContain("Messages:   2");
  });
});

describe("white-labelled exports", () => {
  it("heads the transcript with the host's name, not the platform's", () => {
    const out = buildChatTranscript([{ sender: "A", text: "hi" }], { ...META, productName: "main-dev Law" });
    expect(out).toContain("main-dev Law — session chat transcript");
    expect(out).not.toContain("MIL - Online");
  });

  it("falls back to the built-in name when branding sets none", () => {
    expect(buildChatTranscript([], META)).toContain("MIL - Online — session chat transcript");
    expect(buildChatTranscript([], { ...META, productName: "   " })).toContain("MIL - Online —");
  });

  it("names the file after the host too", () => {
    expect(transcriptFileName("room-abc", EXPORTED_AT, "main-dev Law & Co.")).toBe(
      "main-org-co-chat-room-abc-20260922-1403.txt",
    );
  });
});

describe("transcriptFileName", () => {
  it("embeds room and timestamp", () => {
    expect(transcriptFileName("room-abc", EXPORTED_AT)).toBe("autodrafter-chat-room-abc-20260922-1403.txt");
  });

  it("strips characters a filesystem would reject from a room id", () => {
    expect(transcriptFileName('a/b:c*d e', EXPORTED_AT)).toBe("autodrafter-chat-a-b-c-d-e-20260922-1403.txt");
  });

  it("falls back to 'session' when the room id sanitizes to nothing", () => {
    expect(transcriptFileName("///", EXPORTED_AT)).toBe("autodrafter-chat-session-20260922-1403.txt");
  });
});
