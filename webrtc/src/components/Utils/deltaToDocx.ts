import { generateWord } from "quill-to-word";
import type Delta from "quill-delta";

/** quill-to-word ignores attributes it doesn't know, so `code-block` degrades to plain text. */
export async function deltaToDocx(delta: Delta): Promise<Blob> {
  return (await generateWord(delta, { exportAs: "blob" })) as Blob;
}
