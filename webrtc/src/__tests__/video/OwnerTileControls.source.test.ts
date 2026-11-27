import * as fs from "fs";
import * as path from "path";

// VideoConference is too heavy to mount, so these read its source, as admitReconnect does.
// They pin the host's per-tile controls, what a client does when the host mutes them, and
// that sound now starts on.

const root = path.join(__dirname, "../../..");
const vc = fs.readFileSync(path.join(root, "src/components/Video/VideoConference.tsx"), "utf-8");
const forceMute = vc.slice(vc.indexOf('if (type === "force-mute")'), vc.indexOf('if (type === "mute" && from)'));

describe("host tile controls", () => {
  it("found the code it checks", () => {
    expect(forceMute.length).toBeGreaterThan(50);
  });

  it("gives only the host a menu, and never on their own tile", () => {
    expect(vc).toMatch(/role === "admin" && !isLocalTile[\s\S]{0,200}<TileMenu/);
  });

  it("asks the server to mute someone, naming them", () => {
    expect(vc).toMatch(/type: "force-mute",[\s\S]{0,80}to: /);
  });

  it("mutes only when not already muted, and tells the person why", () => {
    expect(forceMute).toMatch(/isMutedRef\.current/);
    expect(forceMute).toMatch(/toggleMute|setMicMuted/);
    expect(forceMute).toMatch(/setMutedByHost\(true\)/);
    expect(vc).toMatch(/open=\{mutedByHost\}[\s\S]{0,120}The host muted you\./);
  });

  it("lets go of a person's volume tap when they leave", () => {
    const left = vc.slice(vc.indexOf('if (type === "user-left" && from)'));
    expect(left.slice(0, 3000)).toMatch(/releasePeerVolume\(from\)/);
  });
});

describe("sound on join", () => {
  it("starts with other people's sound on", () => {
    expect(vc).toMatch(/const \[remoteAudioMuted, setRemoteAudioMuted\] = useState\(false\)/);
  });

  it("falls back to muted playback and the prompt only when the browser refuses", () => {
    expect(vc).toMatch(/NotAllowedError"\) playMutedAndAskForSound/);
    expect(vc).toMatch(/playMutedAndAskForSound = useCallback\([\s\S]{0,160}setRemoteAudioMuted\(true\)/);
  });
});
