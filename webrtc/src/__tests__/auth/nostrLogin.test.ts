import { AxiosInstance } from "axios";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";

import {
  InvalidNsecError,
  LOGIN_EVENT_KIND,
  NoExtensionError,
  buildLoginEvent,
  fetchLoginChallenge,
  performNostrLogin,
  signChallenge,
  signerForKey,
  signerFromExtension,
  signerFromNsec,
} from "../../components/Utils/nostrLogin";

describe("signerFromNsec", () => {
  it("derives npub and pubkeyHex from a valid nsec", () => {
    const sk = generateSecretKey();
    const pubkeyHex = getPublicKey(sk);
    const nsec = nip19.nsecEncode(sk);

    const signer = signerFromNsec(nsec);

    expect(signer.pubkeyHex).toBe(pubkeyHex);
    expect(signer.npub).toBe(nip19.npubEncode(pubkeyHex));
    expect(signer.signerType).toBe("nsec");
    expect(signer.nsec).toBe(nsec);
  });

  it("throws InvalidNsecError for garbage input", () => {
    expect(() => signerFromNsec("not-a-key")).toThrow(InvalidNsecError);
  });

  it("throws InvalidNsecError for a valid bech32 of the wrong type (npub, not nsec)", () => {
    const sk = generateSecretKey();
    const npub = nip19.npubEncode(getPublicKey(sk));
    expect(() => signerFromNsec(npub)).toThrow(InvalidNsecError);
  });

  it("produces a signed event carrying an id, a sig, and the shared login kind", async () => {
    const sk = generateSecretKey();
    const nsec = nip19.nsecEncode(sk);
    const signer = signerFromNsec(nsec);

    const unsigned = buildLoginEvent(signer.pubkeyHex, "some-challenge");
    const signed = await signer.sign(unsigned);

    expect(signed.kind).toBe(LOGIN_EVENT_KIND);
    expect(signed.kind).toBe(42069);
    expect(typeof signed.id).toBe("string");
    expect(signed.id.length).toBeGreaterThan(0);
    expect(typeof signed.sig).toBe("string");
    expect(signed.sig.length).toBeGreaterThan(0);
  });
});

describe("signerFromExtension", () => {
  const originalNostr = window.nostr;

  afterEach(() => {
    window.nostr = originalNostr;
  });

  it("throws NoExtensionError when window.nostr is absent", async () => {
    // `nostr` is declared optional (src/nostr.d.ts), so deleting it is now valid
    // TypeScript — the @ts-expect-error that used to sit here became unused.
    delete window.nostr;
    await expect(signerFromExtension()).rejects.toThrow(NoExtensionError);
  });

  it("posts exactly what the extension signed, not the event we asked it to sign", async () => {
    // Regression test for the bug in the login component this util replaced: the extension path used to
    // post the *unsigned* event while sending the signature of a (possibly different) signed
    // one. A real extension is free to normalize `created_at` or add tags before signing, and
    // the signature only covers its own version -- so the two must never diverge.
    const pubkeyHex = getPublicKey(generateSecretKey());
    const mutatedEvent = {
      kind: 42069,
      created_at: 999999999, // deliberately different from whatever we asked it to sign
      tags: [["client", "test"]],
      content: "some-challenge",
      pubkey: pubkeyHex,
      id: "mocked-id",
      sig: "mocked-sig",
    };

    window.nostr = {
      getPublicKey: jest.fn().mockResolvedValue(pubkeyHex),
      signEvent: jest.fn().mockResolvedValue(mutatedEvent),
    } as unknown as Window["nostr"];

    const signer = await signerFromExtension();
    expect(signer.signerType).toBe("nip-07");
    expect(signer.nsec).toBeUndefined();

    const requested = buildLoginEvent(pubkeyHex, "some-challenge");
    const signed = await signer.sign(requested);

    expect(signed).toEqual(mutatedEvent);
    expect(signed.created_at).not.toBe(requested.created_at);
  });
});

describe("fetchLoginChallenge", () => {
  it("URL-encodes the npub in the challenge request", async () => {
    const get = jest.fn().mockResolvedValue({ data: { challenge: "abc123" } });
    const http = { get } as unknown as AxiosInstance;

    const challenge = await fetchLoginChallenge("npub1 with space", http);

    expect(challenge).toBe("abc123");
    expect(get).toHaveBeenCalledWith(
      `/api/login/challenge?npub=${encodeURIComponent("npub1 with space")}`
    );
  });
});

describe("performNostrLogin", () => {
  it("fetches a challenge, signs it, and posts npub/signature/event with credentials", async () => {
    const get = jest.fn().mockResolvedValue({ data: { challenge: "the-challenge" } });
    const post = jest.fn().mockResolvedValue({ data: { status: "ok" } });
    const http = { get, post } as unknown as AxiosInstance;

    const sk = generateSecretKey();
    const signer = signerFromNsec(nip19.nsecEncode(sk));

    const result = await performNostrLogin<{ status: string }>({
      signer,
      endpoint: "/api/login/verify_unified",
      http,
    });

    expect(result).toEqual({ status: "ok" });
    expect(post).toHaveBeenCalledTimes(1);
    const [endpoint, body, config] = post.mock.calls[0];
    expect(endpoint).toBe("/api/login/verify_unified");
    expect(body.npub).toBe(signer.npub);
    expect(typeof body.signature).toBe("string");
    expect(body.event.content).toBe("the-challenge");
    expect(config).toEqual({ withCredentials: true });
  });

  it("names this site in the signed event, so another organization refuses a replay of it", async () => {
    const get = jest.fn().mockResolvedValue({ data: { challenge: "the-challenge" } });
    const post = jest.fn().mockResolvedValue({ data: {} });
    const http = { get, post } as unknown as AxiosInstance;
    const signer = signerFromNsec(nip19.nsecEncode(generateSecretKey()));

    await performNostrLogin({ signer, endpoint: "/api/login/verify_unified", http });

    const body = post.mock.calls[0][1];
    expect(body.event.tags).toContainEqual(["server", window.location.origin]);
  });

  it("hands a browser extension the server tag to sign", async () => {
    const pubkeyHex = getPublicKey(generateSecretKey());
    const signEvent = jest.fn().mockImplementation(async (e) => ({ ...e, id: "id", sig: "sig" }));
    const originalNostr = window.nostr;
    window.nostr = {
      getPublicKey: jest.fn().mockResolvedValue(pubkeyHex),
      signEvent,
    } as unknown as Window["nostr"];

    try {
      const get = jest.fn().mockResolvedValue({ data: { challenge: "the-challenge" } });
      const post = jest.fn().mockResolvedValue({ data: {} });
      const http = { get, post } as unknown as AxiosInstance;

      await performNostrLogin({
        signer: await signerFromExtension(),
        endpoint: "/api/login/verify_unified",
        http,
      });

      expect(signEvent.mock.calls[0][0].tags).toContainEqual(["server", window.location.origin]);
      expect(post.mock.calls[0][1].event.tags).toContainEqual(["server", window.location.origin]);
    } finally {
      window.nostr = originalNostr;
    }
  });
});

describe("signChallenge", () => {
  it("fetches a challenge for the signer's npub and returns the proof a signup posts", async () => {
    const get = jest.fn().mockResolvedValue({ data: { challenge: "the-challenge" } });
    const http = { get } as unknown as AxiosInstance;
    const signer = signerFromNsec(nip19.nsecEncode(generateSecretKey()));

    const proof = await signChallenge(signer, http);

    expect(get).toHaveBeenCalledWith(`/api/login/challenge?npub=${encodeURIComponent(signer.npub)}`);
    expect(proof.npub).toBe(signer.npub);
    expect(proof.event.content).toBe("the-challenge");
    expect(proof.event.tags).toContainEqual(["server", window.location.origin]);
    expect(proof.signature).toBe(proof.event.sig);
  });
});

describe("signerForKey", () => {
  const originalNostr = window.nostr;
  afterEach(() => {
    window.nostr = originalNostr;
  });

  it("signs with the key when there is one", async () => {
    const nsec = nip19.nsecEncode(generateSecretKey());
    const signer = await signerForKey(nsec);
    expect(signer.signerType).toBe("nsec");
    expect(signer.npub).toBe(signerFromNsec(nsec).npub);
  });

  it("signs through the extension when there is no key", async () => {
    const pubkeyHex = getPublicKey(generateSecretKey());
    window.nostr = {
      getPublicKey: jest.fn().mockResolvedValue(pubkeyHex),
      signEvent: jest.fn(),
    } as unknown as Window["nostr"];
    const signer = await signerForKey("");
    expect(signer.signerType).toBe("nip-07");
    expect(signer.pubkeyHex).toBe(pubkeyHex);
  });
});

describe("buildLoginEvent", () => {
  it("carries the origin of the page in a server tag", () => {
    const ev = buildLoginEvent("ab".repeat(32), "c");
    expect(ev.tags).toEqual([["server", window.location.origin]]);
  });
});
