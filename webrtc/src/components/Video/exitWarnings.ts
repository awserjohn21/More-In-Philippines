/**
 * What to tell someone about the room's documents as they leave it.
 *
 * A room's documents do not outlive the consultation for anyone but the lawyer who owns it:
 * `room_access` grants a client entry only inside their booking window plus an hour's grace
 * (or a 12-hour host admission), and the download route serves anyone but the owning lawyer a
 * single document — whichever one is on the stage right now. So "save it before you go" is
 * literally true for a client and false for the lawyer, and the wording has to know which.
 *
 * It also has to know what they can *actually* save. Telling a client to download files that
 * are lawyer-only would send them to a disabled button; the two counts are kept apart so the
 * message never promises something the UI withholds.
 *
 * Pure so the wording can be asserted rather than eyeballed in a dialog.
 */
export interface RoomDocumentExposure {
  /**
   * Documents the leaver can still put on their own disk from this room. Drafts authored or
   * text-uploaded in-session: generated from the editor, so unsigned working copies by nature.
   */
  draftsToSave: number;
  /** Documents present in the room that this leaver may not retrieve at all. */
  lawyerOnly: number;
}

export function documentExitWarning(
  exposure: RoomDocumentExposure,
  isOwningLawyer: boolean,
): string {
  // The room is theirs and so are its files, for as long as the room exists.
  if (isOwningLawyer) return "";

  const { draftsToSave, lawyerOnly } = exposure;

  if (draftsToSave > 0) {
    const noun = draftsToSave === 1 ? "document" : "documents";
    const it = draftsToSave === 1 ? "it" : "them";
    return (
      ` You have ${draftsToSave} ${noun} here that you can still save — download ${it} now,` +
      " because this room's documents are not available to you after the consultation." +
      " Anything you save is an unsigned working copy, not a signed document."
    );
  }

  if (lawyerOnly > 0) {
    const shared = lawyerOnly === 1 ? "The document" : "The documents";
    const stay = lawyerOnly === 1 ? "stays" : "stay";
    return (
      ` ${shared} shared here ${stay} with your lawyer — you will not be able to open` +
      " them again after the consultation."
    );
  }

  return "";
}
