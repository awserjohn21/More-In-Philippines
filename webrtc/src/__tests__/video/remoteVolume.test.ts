import { releasePeerVolume, setPeerVolume } from "../../components/Video/remoteVolume";

// iPhone Safari ignores HTMLMediaElement.volume, so a host's per-person volume has to go through
// Web Audio. These pin the swap between the element's own output and the gain path.

function fakeCtx() {
  const gain = { gain: { value: 1 }, connect: jest.fn(), disconnect: jest.fn() };
  const source = { connect: jest.fn(), disconnect: jest.fn() };
  const ctx = {
    state: "running",
    destination: {},
    resume: jest.fn(() => Promise.resolve()),
    createGain: jest.fn(() => gain),
    createMediaStreamSource: jest.fn(() => source),
  };
  return { ctx: ctx as unknown as AudioContext, gain, source, raw: ctx };
}

const stream = {} as MediaStream;

afterEach(() => releasePeerVolume("p1"));

describe("setPeerVolume", () => {
  it("routes the person through a gain node and mutes the element below 100%", () => {
    const { ctx, gain, source } = fakeCtx();
    const el = { muted: false } as HTMLMediaElement;

    setPeerVolume(ctx, "p1", stream, el, 0.4);

    expect(el.muted).toBe(true);
    expect(gain.gain.value).toBeCloseTo(0.4);
    expect(source.connect).toHaveBeenCalledWith(gain);
    expect(gain.connect).toHaveBeenCalled();
  });

  it("reuses one tap per person while the slider moves", () => {
    const { ctx, gain, raw } = fakeCtx();
    const el = { muted: false } as HTMLMediaElement;

    setPeerVolume(ctx, "p1", stream, el, 0.4);
    setPeerVolume(ctx, "p1", stream, el, 0.2);

    expect(raw.createMediaStreamSource).toHaveBeenCalledTimes(1);
    expect(gain.gain.value).toBeCloseTo(0.2);
  });

  it("hands the sound back to the element at 100%", () => {
    const { ctx, source } = fakeCtx();
    const el = { muted: false } as HTMLMediaElement;

    setPeerVolume(ctx, "p1", stream, el, 0.4);
    setPeerVolume(ctx, "p1", stream, el, 1);

    expect(el.muted).toBe(false);
    expect(source.disconnect).toHaveBeenCalled();
  });

  it("wakes a suspended audio context", () => {
    const { ctx, raw } = fakeCtx();
    raw.state = "suspended";

    setPeerVolume(ctx, "p1", stream, { muted: false } as HTMLMediaElement, 0.5);

    expect(raw.resume).toHaveBeenCalled();
  });
});

describe("releasePeerVolume", () => {
  it("disconnects the tap when the person leaves", () => {
    const { ctx, source, gain } = fakeCtx();
    setPeerVolume(ctx, "p1", stream, { muted: false } as HTMLMediaElement, 0.4);

    releasePeerVolume("p1");

    expect(source.disconnect).toHaveBeenCalled();
    expect(gain.disconnect).toHaveBeenCalled();
  });
});
