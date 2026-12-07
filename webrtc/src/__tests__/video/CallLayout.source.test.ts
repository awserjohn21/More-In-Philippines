import * as fs from "fs";
import * as path from "path";

// VideoConference is too heavy to mount, so these read its source. They pin the call layout
// fixes from the Nov 26 phone and desktop test.

const root = path.join(__dirname, "../../..");
const vc = fs.readFileSync(path.join(root, "src/components/Video/VideoConference.tsx"), "utf-8");
const phoneBar = vc.slice(vc.indexOf("<PhoneCallBar"), vc.indexOf("/>", vc.indexOf("<PhoneCallBar")));
const css = fs.readFileSync(path.join(root, "src/components/css/Chat.css"), "utf-8");
const shell = css.slice(css.indexOf(".session-shell {"), css.indexOf("}", css.indexOf(".session-shell {")));

describe("call layout", () => {
  it("found the code it checks", () => {
    expect(phoneBar.length).toBeGreaterThan(50);
  });

  it("puts Share in the phone's More row only where the browser can share", () => {
    expect(phoneBar).toMatch(/onShare=\{canShareDisplay \?/);
    expect(phoneBar).toMatch(/isSharing=\{isSharingScreen\}/);
  });

  it("keeps you in the row of tiles while you share, showing your camera", () => {
    expect(vc).toMatch(/sid !== spotlightPeerId \|\| sid === localPeerId/);
    expect(vc).toMatch(/isSharingScreen \? attachShareCamera : attachLocalVideo/);
  });

  it("drops the camera bubble and its hide button", () => {
    expect(vc).not.toMatch(/showSharePreview/);
    expect(vc).not.toMatch(/"Hide camera preview"/);
  });

  it("shows the other person in the phone's small picture while you share", () => {
    expect(vc).toMatch(/pickSharePip\(remoteActiveSpeakerId, remotePeerIds\)/);
  });

  it("lets you drag your picture to a corner, starting top-right", () => {
    expect(vc).toMatch(/useState<PipCorner>\("tr"\)/);
    expect(vc).toMatch(/pipDragHandlers\(setPipCorner\)/);
  });

  it("moves pop-up messages to the top for as long as the call is on screen", () => {
    expect(vc).toMatch(/setAlertAnchor\("top"\);\s*return \(\) => setAlertAnchor\("bottom"\)/);
  });

  it("no longer hides Share under Other", () => {
    expect(vc).not.toMatch(/"Share your screen"/);
  });

  it("keeps the phone call bar above the browser's own toolbar", () => {
    expect(shell.length).toBeGreaterThan(10);
    expect(shell).not.toMatch(/\d+vh/);
  });

  it("centers the camera strip below a shared screen without clipping overflow", () => {
    const strip = vc.slice(vc.indexOf('effectiveMode === "spotlight-strip"'), vc.indexOf('effectiveMode === "speaker"'));
    expect(strip).toMatch(/justifyContent:\s*"safe center"/);
  });
});
