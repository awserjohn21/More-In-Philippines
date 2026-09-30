import { useEffect, useState } from "react";
import { Box } from "@mui/material";
import { QuillBinding } from "y-quill";
import * as Y from "yjs";

import { createAuthedProvider } from "../Utils/yjsProvider";
import { mountParchmentQuill } from "./parchmentQuill";
import { PARCHMENT_INK } from "./sessionPalette";

/**
 * A document authored in-session, live on the room's stage.
 *
 * **Mounted only while such a document is being presented.** Its parent renders it inside the
 * presented-document branch of the stage, so stopping the presentation unmounts it and takes
 * the Quill, the Yjs provider and its socket with it. It is not part of the conference
 * furniture, and it is never reached for a stored binary — those go to `PresentedFile`.
 *
 * It replaced a sanitised snapshot of the body, which was a still photograph: the presenter
 * could not correct a document while talking through it, and the audience were reading a copy
 * taken at the moment "Present" was pressed. Binding the stage to the same Yjs document the
 * compose sheet edits makes those the same document — a correction appears on every screen as
 * it is typed.
 *
 * `editable` follows the compose sheet rather than the viewer: the Yjs server's
 * `participantMayWrite` refuses a participant's writes to a `-doc-` body outright, so
 * offering anyone else a cursor would be writing cheques the socket bounces. The client is a
 * live *reader* — the lawyer's keystrokes must reach their screen as they are typed.
 */
interface Props {
  /** Yjs document name — `bodyDocName(room, epoch, doc)`, so the stage and the compose sheet
   *  open the same document rather than two that merely look alike. */
  docName: string;
  editable: boolean;
}

export default function PresentedDocument({ docName, editable }: Props) {
  // State, not a ref: the effect has to run once the node exists, and a ref cannot be a
  // dependency. Same reasoning as the compose sheet's own host.
  const [host, setHost] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!host) return;

    const ydoc = new Y.Doc();
    const provider = createAuthedProvider(docName, ydoc);
    const quill = mountParchmentQuill(host, {
      editable,
      placeholder: editable ? "Type here — everyone in the room sees it as you write." : "",
    });
    // Awareness only for someone who can actually write, so a read-only viewer does not
    // broadcast a cursor into a document they cannot touch.
    const binding = new QuillBinding(ydoc.getText("body"), quill, editable ? provider.awareness : undefined);

    return () => {
      binding.destroy();
      provider.destroy();
      ydoc.destroy();
    };
  }, [docName, editable, host]);

  return (
    <Box
      ref={setHost}
      sx={{
        mt: 2,
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        color: PARCHMENT_INK,
        // The editor is the stage here, so it takes the height rather than scrolling inside a
        // box of its own, and its chrome is dropped — the panel is already the page.
        "& .ql-container": { flex: 1, minHeight: 0, overflowY: "auto", border: 0, fontSize: "1.05rem" },
        // Quill lays its toolbar out as inline-block groups, which on a stage this wide
        // leaves every control bunched into the left corner against a long empty bar.
        // Centring the groups and spacing them with a gap (rather than Quill's fixed
        // 15px right margin, which also puts a stray margin after the last group) gives
        // the bar the width it occupies, and it wraps rather than overflowing when the
        // stage is narrow.
        "& .ql-toolbar": {
          border: 0,
          borderBottom: "1px solid rgba(16, 45, 55, 0.2)",
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "center",
          rowGap: 0.5,
          columnGap: 2,
          px: 1,
        },
        "& .ql-toolbar .ql-formats": {
          display: "inline-flex",
          alignItems: "center",
          m: 0,
        },
        "& > div": { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 },
      }}
    />
  );
}
