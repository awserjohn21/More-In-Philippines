// A Word file shown in a call must never run code hidden inside it. This runs when someone
// presents a .docx: if it fails, an uploaded file could take over other people's accounts.
import { renderDocxSafely, sweepRenderedDocx } from "../../components/Video/safeDocxRender";

const renderAsync = jest.fn();
jest.mock("docx-preview", () => ({ renderAsync: (...args: unknown[]) => renderAsync(...args) }));

const blob = new Blob(["docx"]);

beforeEach(() => renderAsync.mockReset().mockResolvedValue(undefined));

describe("renderDocxSafely", () => {
  it("turns off embedded web pages even if a caller asks for them", async () => {
    const host = document.createElement("div");
    await renderDocxSafely(blob, host, { renderAltChunks: true, renderHeaders: true });

    const [, target, , options] = renderAsync.mock.calls[0];
    expect(target).toBe(host);
    expect(options.renderAltChunks).toBe(false);
    expect(options.renderHeaders).toBe(true);
  });

  it("sweeps what the renderer drew", async () => {
    const host = document.createElement("div");
    renderAsync.mockImplementation(async (_b: Blob, h: HTMLElement) => {
      h.innerHTML = '<p>text</p><iframe srcdoc="<script>x()</script>"></iframe>';
    });
    await renderDocxSafely(blob, host, {});

    expect(host.querySelector("iframe")).toBeNull();
    expect(host.textContent).toBe("text");
  });
});

describe("sweepRenderedDocx", () => {
  it("removes frames, plugins and scripts the renderer left behind", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <section><p>kept</p>
        <iframe></iframe><frame></frame><object></object><embed>
        <script>bad()</script><form></form><base href="https://evil.test/">
        <meta http-equiv="refresh" content="0"><link rel="import" href="x">
      </section>`;
    sweepRenderedDocx(host);

    expect(host.querySelectorAll("iframe, frame, object, embed, script, form, base, meta, link"))
      .toHaveLength(0);
    expect(host.querySelector("p")?.textContent).toBe("kept");
  });

  it("strips links that are not web, email or in-page", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <a id="js" href="javascript:alert(1)">js</a>
      <a id="js-case" href=" JaVaScRiPt:alert(1)">js2</a>
      <a id="data" href="data:text/html,<script>x()</script>">data</a>
      <a id="vb" href="vbscript:msgbox">vb</a>
      <a id="web" href="https://example.org/">web</a>
      <a id="mail" href="mailto:a@example.org">mail</a>
      <a id="bookmark" href="#clause-4">bookmark</a>`;
    sweepRenderedDocx(host);

    for (const id of ["js", "js-case", "data", "vb"]) {
      const a = host.querySelector(`#${id}`)!;
      expect(a.hasAttribute("href")).toBe(false);
      expect(a.textContent).not.toBe("");
    }
    expect(host.querySelector("#web")!.getAttribute("href")).toBe("https://example.org/");
    expect(host.querySelector("#mail")!.getAttribute("href")).toBe("mailto:a@example.org");
    expect(host.querySelector("#bookmark")!.getAttribute("href")).toBe("#clause-4");
  });
});
