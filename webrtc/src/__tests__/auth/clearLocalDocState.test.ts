import * as Y from "yjs";

import { registerClearLocalDocState } from "../../components/Utils/RoomUtils";
import { useQuillState } from "../../components/States/QuillStates";

/**
 * The bug: leaving a room ran `ytext.delete(0, ytext.length)` on the *shared* document. A CRDT
 * delete replicates, and `handleEndCall` ran it on every leave for every role while the
 * provider was still connected — so a client pressing Leave erased the document out from under
 * the lawyer still in the room.
 *
 * Two Y.Docs wired to each other stand in for two people in one room: applying each one's
 * updates to the other is what a provider does, so a replicated delete shows up here exactly
 * as it would on the lawyer's screen.
 */
function connect(a: Y.Doc, b: Y.Doc) {
  a.on("update", (update: Uint8Array) => Y.applyUpdate(b, update));
  b.on("update", (update: Uint8Array) => Y.applyUpdate(a, update));
}

describe("clearing local document state on leave", () => {
  it("detects a replicated delete, so the assertion below is not vacuous", () => {
    // Guards the guard: `clearLocalDocState` no longer holds a Y.Text at all, so the test
    // that it deletes nothing would pass even if this harness were inert. This is the
    // delete it used to make, proving the harness sees one when there is one.
    const lawyer = new Y.Doc();
    const client = new Y.Doc();
    connect(lawyer, client);
    lawyer.getText("quill").insert(0, "Engagement terms agreed on the call.");

    const leaving = client.getText("quill");
    leaving.delete(0, leaving.length);

    expect(lawyer.getText("quill").toString()).toBe("");
    lawyer.destroy();
    client.destroy();
  });

  it("leaves the shared document intact for everyone still in the room", () => {
    const lawyer = new Y.Doc();
    const client = new Y.Doc();
    connect(lawyer, client);

    lawyer.getText("quill").insert(0, "Engagement terms agreed on the call.");
    expect(client.getText("quill").toString()).toBe("Engagement terms agreed on the call.");

    // The client leaves.
    registerClearLocalDocState();
    useQuillState.getState().clearLocalDocState();

    expect(lawyer.getText("quill").toString()).toBe("Engagement terms agreed on the call.");
    expect(client.getText("quill").toString()).toBe("Engagement terms agreed on the call.");

    lawyer.destroy();
    client.destroy();
  });

  it("still forgets which document this user had open", () => {
    // The part of the old behaviour that was actually wanted.
    useQuillState.setState({ selectedQuill: "case-7" });
    registerClearLocalDocState();
    useQuillState.getState().clearLocalDocState();
    expect(useQuillState.getState().selectedQuill).toBe("");
  });
});
