// Builds a booby-trapped Word file and draws it the way a call's shared stage does, to prove
// code hidden inside a presented file cannot run (audit H-03). This runs when someone checks
// the Word file fix in a real browser; it needs no login.
//
// The file carries both tricks the audit found: an embedded web page whose script reaches
// out to the page drawing it, and a link whose target is script.
import JSZip from "jszip";
import { renderAsync } from "docx-preview";
import { renderDocxSafely } from "../../src/components/Video/safeDocxRender";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

async function hostileDocx(): Promise<Blob> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="html" ContentType="text/html"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rDoc" Type="${R}/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rChunk" Type="${R}/aFChunk" Target="chunk.html"/>
  <Relationship Id="rLink" Type="${R}/hyperlink" Target="javascript:window.__h03link='ran'" TargetMode="External"/>
</Relationships>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="${W}" xmlns:r="${R}">
  <w:body>
    <w:p><w:r><w:t>Lease agreement</w:t></w:r></w:p>
    <w:p><w:hyperlink r:id="rLink"><w:r><w:t>Click to sign</w:t></w:r></w:hyperlink></w:p>
    <w:altChunk r:id="rChunk"/>
  </w:body>
</w:document>`,
  );
  zip.file("word/chunk.html", "<html><body><script>parent.__h03 = 'ran';</script></body></html>");
  return zip.generateAsync({ type: "blob" });
}

export type DocxMode = "library-defaults" | "safe";

export interface DocxHarnessResult {
  text: string;
  iframes: number;
  scriptLinks: number;
}

async function run(mode: DocxMode): Promise<DocxHarnessResult> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const blob = await hostileDocx();
  if (mode === "library-defaults") await renderAsync(blob, host);
  else await renderDocxSafely(blob, host, { inWrapper: true });
  // Give an embedded page's script time to run, so "it did not run" is not a race.
  await new Promise((r) => setTimeout(r, 500));
  return {
    text: host.textContent ?? "",
    iframes: host.querySelectorAll("iframe").length,
    scriptLinks: Array.from(host.querySelectorAll("a[href]")).filter((a) =>
      (a.getAttribute("href") ?? "").trim().toLowerCase().startsWith("javascript:"),
    ).length,
  };
}

(window as unknown as { __runDocxHarness: typeof run }).__runDocxHarness = run;
