import Quill from "quill";
import Delta from "quill-delta";

/** 
 * Converts an HTML string to a Quill Delta.
 * Uses a temporary off-screen DOM element and a transient Quill instance for the conversion.
 * @param html - The HTML string to convert.
 * @returns A Quill Delta representing the content.
 */
export const htmlToDelta = (html: string): Delta => {
  const tempEditor = document.createElement("div");
  document.body.appendChild(tempEditor); // Attach to DOM temporarily

  const quill = new Quill(tempEditor);
  const delta = quill.clipboard.convert({ html }); // Convert HTML string to Delta

  quill.disable(); // Optional: clean up
  document.body.removeChild(tempEditor);

  return delta;
};
