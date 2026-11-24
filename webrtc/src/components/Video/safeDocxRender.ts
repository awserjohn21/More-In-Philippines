// Draws a presented Word file as plain pages, so nothing hidden inside the file can run on a
// viewer's screen. This runs when the user presents a .docx in a call or watches one being
// presented; a fault shows as a blank stage, missing text, or a link that does nothing.
import type { Options } from "docx-preview";

export type DocxRenderOptions = Partial<Options>;

// Nothing the renderer legitimately draws for a document's text needs any of these; each could
// load or run something with the app's own access.
const ACTIVE_ELEMENTS = "iframe, frame, object, embed, script, base, form, meta, link";
const SAFE_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

export async function renderDocxSafely(
  blob: Blob,
  host: HTMLElement,
  options: DocxRenderOptions,
): Promise<void> {
  // Loaded on demand: the renderer pulls in a ZIP reader and a stylesheet generator, and most
  // sessions never present a `.docx` at all.
  const { renderAsync } = await import("docx-preview");
  await renderAsync(blob, host, undefined, {
    ...options,
    // docx-preview 0.4.0 defaults this to true and puts an embedded HTML part into an
    // unsandboxed iframe, where the uploader's script runs as MoreInLaw in every viewer's
    // browser (audit H-03). Set last so no caller's options can turn it back on.
    renderAltChunks: false,
  });
  sweepRenderedDocx(host);
}

/**
 * Second line of defence behind `renderAltChunks: false`: whatever a future renderer version
 * draws, no frame or script survives and no link can run code when clicked. The renderer copies
 * a hyperlink's target verbatim, so a `javascript:` link would otherwise reach the page.
 */
export function sweepRenderedDocx(host: HTMLElement): void {
  host.querySelectorAll(ACTIVE_ELEMENTS).forEach((el) => el.remove());
  host.querySelectorAll("a[href]").forEach((a) => {
    let protocol: string | null = null;
    try {
      protocol = new URL(a.getAttribute("href") ?? "", document.baseURI).protocol;
    } catch {
      // Unparseable: treated like an unsafe scheme.
    }
    if (!protocol || !SAFE_LINK_PROTOCOLS.has(protocol)) a.removeAttribute("href");
  });
}
