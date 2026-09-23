/**
 * A read-only viewer must render the presenter's edits as they arrive.
 *
 * The server side of this is already proven: a participant connection receives the host's
 * updates and has its own writes dropped. What this pins is the half that lives in the
 * browser — that a Quill mounted `readOnly` (which is what a client gets on the stage) still
 * applies remote Yjs updates to the DOM rather than sitting on the content it started with.
 */
import Quill from "quill";
import { QuillBinding } from "y-quill";
import * as Y from "yjs";

/** Mirrors `mountParchmentQuill`'s construction, minus the parchment styling. */
function mount(editable: boolean) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const el = document.createElement("div");
  host.appendChild(el);
  const quill = new Quill(el, {
    theme: "snow",
    modules: { toolbar: editable ? [["bold"]] : false },
    readOnly: !editable,
  });
  return { host, quill };
}

/** Text as the user would actually see it, read back out of the DOM. */
const rendered = (host: HTMLElement) =>
  (host.querySelector(".ql-editor")?.textContent ?? "").replace(/\uFEFF/g, "").trim();

describe("a presented document on a viewer's screen", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("renders an edit made after the viewer already joined", () => {
    // Two docs joined by hand, standing in for the two ends of the Yjs socket.
    const presenterDoc = new Y.Doc();
    const viewerDoc = new Y.Doc();
    const relay = (from: Y.Doc, to: Y.Doc) =>
      from.on("update", (u: Uint8Array) => Y.applyUpdate(to, u));
    relay(presenterDoc, viewerDoc);

    const { host, quill } = mount(false);
    new QuillBinding(viewerDoc.getText("body"), quill);

    presenterDoc.getText("body").insert(0, "Clause 4 is struck.");

    expect(rendered(host)).toBe("Clause 4 is struck.");
  });

  it("renders content that already existed when the viewer joined", () => {
    const presenterDoc = new Y.Doc();
    presenterDoc.getText("body").insert(0, "Existing draft.");

    const viewerDoc = new Y.Doc();
    Y.applyUpdate(viewerDoc, Y.encodeStateAsUpdate(presenterDoc));

    const { host, quill } = mount(false);
    new QuillBinding(viewerDoc.getText("body"), quill);

    expect(rendered(host)).toBe("Existing draft.");
  });

  it("keeps rendering each subsequent edit, not just the first", () => {
    const presenterDoc = new Y.Doc();
    const viewerDoc = new Y.Doc();
    presenterDoc.on("update", (u: Uint8Array) => Y.applyUpdate(viewerDoc, u));

    const { host, quill } = mount(false);
    new QuillBinding(viewerDoc.getText("body"), quill);

    const text = presenterDoc.getText("body");
    text.insert(0, "One.");
    text.insert(text.length, " Two.");
    text.insert(text.length, " Three.");

    expect(rendered(host)).toBe("One. Two. Three.");
  });
});
