import { resolveStageSizing } from "../../components/Video/stageSizing";

/**
 * The regression that prompted these: with nothing presented, the rule still returned the
 * narrow-rail cap, so the participants rendered in a ~300px box beside an empty stage. It
 * emits flex values, so nothing failed — it just looked wrong.
 */
describe("stage sizing", () => {
  describe("when no document is on the stage", () => {
    it("gives video the whole stage and never a rail", () => {
      for (const stageLayout of ["auto", "split", "document"] as const) {
        for (const isScreenSharing of [false, true]) {
          const sizing = resolveStageSizing({ docOnStage: false, stageLayout, isScreenSharing });
          expect(sizing).toEqual({ doc: 0, video: 1, videoRail: false });
        }
      }
    });
  });

  describe("when a document is on the stage", () => {
    it("auto: the document dominates and participants drop to a rail", () => {
      const sizing = resolveStageSizing({ docOnStage: true, stageLayout: "auto", isScreenSharing: false });
      expect(sizing.doc).toBeGreaterThan(sizing.video);
      expect(sizing.videoRail).toBe(true);
    });

    it("auto: a screen share outranks the document, and the rail is dropped", () => {
      const sizing = resolveStageSizing({ docOnStage: true, stageLayout: "auto", isScreenSharing: true });
      expect(sizing.video).toBeGreaterThan(sizing.doc);
      expect(sizing.videoRail).toBe(false);
    });

    it("split: equal, so a screen share and a document can be read together", () => {
      const sizing = resolveStageSizing({ docOnStage: true, stageLayout: "split", isScreenSharing: true });
      expect(sizing.doc).toBe(sizing.video);
      expect(sizing.videoRail).toBe(false);
    });

    it("document: the stage is handed over and video becomes the rail", () => {
      const sizing = resolveStageSizing({ docOnStage: true, stageLayout: "document", isScreenSharing: false });
      expect(sizing.video).toBe(0);
      expect(sizing.videoRail).toBe(true);
    });
  });

  it("only ever rails the video column while something else occupies the stage", () => {
    // The invariant the regression broke, stated once rather than implied by the cases above.
    for (const stageLayout of ["auto", "split", "document"] as const) {
      for (const isScreenSharing of [false, true]) {
        const sizing = resolveStageSizing({ docOnStage: false, stageLayout, isScreenSharing });
        expect(sizing.videoRail).toBe(false);
      }
    }
  });
});
