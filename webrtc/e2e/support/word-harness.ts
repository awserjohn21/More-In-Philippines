// Turns a short document into a Word file with the same code as "Download as Word", so a test
// can prove the export still works under the site's browser safety rule. This runs only from
// csp-smoke.spec.ts; it needs no login.
import Delta from "quill-delta";
import { deltaToDocx } from "../../src/components/Utils/deltaToDocx";

async function run(): Promise<{ size: number; zipMagic: boolean }> {
  const blob = await deltaToDocx(
    new Delta().insert("Lease agreement\n", { header: 1 }).insert("Signed by both parties.\n"),
  );
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  return { size: blob.size, zipMagic: head[0] === 0x50 && head[1] === 0x4b };
}

(window as unknown as { __runWordHarness: typeof run }).__runWordHarness = run;
