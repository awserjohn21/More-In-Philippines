import * as fs from "fs";
import * as path from "path";

// VideoConference is too heavy to mount, so these read its source. They pin the call layout
// fixes from the Nov 26 phone and desktop test.

const root = path.join(__dirname, "../../..");
const vc = fs.readFileSync(path.join(root, "src/components/Video/VideoConference.tsx"), "utf-8");
const phoneBar = vc.slice(vc.indexOf("<PhoneCallBar"), vc.indexOf("/>", vc.indexOf("<PhoneCallBar")));

describe("call layout", () => {
  it("found the code it checks", () => {
    expect(phoneBar.length).toBeGreaterThan(50);
  });

  it("puts Share in the phone's More row only where the browser can share", () => {
    expect(phoneBar).toMatch(/onShare=\{canShareDisplay \?/);
    expect(phoneBar).toMatch(/isSharing=\{isSharingScreen\}/);
  });

  it("moves pop-up messages to the top for as long as the call is on screen", () => {
    expect(vc).toMatch(/setAlertAnchor\("top"\);\s*return \(\) => setAlertAnchor\("bottom"\)/);
  });

  it("no longer hides Share under Other", () => {
    expect(vc).not.toMatch(/"Share your screen"/);
  });
});