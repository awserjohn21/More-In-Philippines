import Quill from "quill";
import { alpha } from "@mui/material";

import { PARCHMENT, PARCHMENT_INK } from "./sessionPalette";

/**
 * Mounts a Quill styled as the room's parchment into `host`, replacing whatever was there.
 *
 * Extracted because the compose sheet and the presented-document stage both put an editor on
 * the same document: two copies of this would be two places for the toolbar contrast to be
 * fixed, and a document that looks like a different document depending on where it is opened.
 *
 * Returns the instance only — binding it to Yjs is the caller's, since the two call sites
 * differ in which document they open and when they tear it down.
 */
export function mountParchmentQuill(
  host: HTMLElement,
  { editable, placeholder }: { editable: boolean; placeholder?: string },
): Quill {
  host.innerHTML = "";
  const editorElement = document.createElement("div");
  host.appendChild(editorElement);

  const quill = new Quill(editorElement, {
    theme: "snow",
    placeholder,
    modules: {
      toolbar: editable
        ? [
            [{ header: [1, 2, false] }],
            ["bold", "italic", "underline"],
            [{ list: "ordered" }, { list: "bullet" }],
            ["blockquote", "code-block"],
            ["link"],
            ["clean"],
          ]
        : false,
    },
    readOnly: !editable,
  });

  (editorElement.parentElement as HTMLElement).style.backgroundColor = PARCHMENT;
  editorElement.style.color = PARCHMENT_INK;
  editorElement.style.fontFamily = '"Cormorant Garamond", serif';
  editorElement.style.fontSize = "1.05rem";

  const toolbar = host.querySelector(".ql-toolbar");
  if (toolbar) {
    (toolbar as HTMLElement).style.backgroundColor = alpha(PARCHMENT, 0.9);
    (toolbar as HTMLElement).style.borderColor = alpha(PARCHMENT_INK, 0.2);
    // Quill ships its icons as SVG strokes coloured for a light chrome; on parchment they
    // need the ink set explicitly or the toolbar reads as a row of empty boxes.
    toolbar.querySelectorAll(".ql-stroke, .ql-fill").forEach((icon) => {
      (icon as SVGElement).setAttribute("stroke", PARCHMENT_INK);
      (icon as SVGElement).setAttribute("fill", PARCHMENT_INK);
    });
  }

  return quill;
}
