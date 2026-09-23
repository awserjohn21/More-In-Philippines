/**
 * What to tell someone about the room's documents as they leave it.
 *
 * **A room's documents do not outlive the consultation, for anyone — including the lawyer who
 * owns the room.** `end_session_for_room` bumps the session epoch and then erases every
 * document belonging to the session that just ended, object and row both, with no recovery
 * path (`services::session_document_lifecycle::erase_ended_session`). The consultation is the
 * retention boundary, so downloading is the only way anything survives it.
 *
 * That is why the lawyer is warned too. This module used to return "" for them, on the
 * reasoning that the room was theirs and so were its files for as long as it existed — true
 * when documents lived for two years, and actively misleading now that ending the session
 * destroys them. The lawyer is in fact the one person who can save *everything*, and usually
 * the one who ends the session.
 *
 * It also has to know what each leaver can *actually* save. Telling a client to download files
 * that are lawyer-only would send them to a disabled button; the two counts are kept apart so
 * the message never promises something the UI withholds.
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
  const { draftsToSave, lawyerOnly } = exposure;

  // The lawyer can save every document in the room, so there is only one thing worth saying:
  // ending the session destroys them. Said plainly, because they are usually the one who ends it.
  if (isOwningLawyer) {
    if (draftsToSave === 0) return "";
    const noun = draftsToSave === 1 ? "document" : "documents";
    const it = draftsToSave === 1 ? "it" : "them";
    return (
      ` This room has ${draftsToSave} ${noun}. Download ${it} before the session ends —` +
      " the room's documents are erased when it does, and cannot be recovered."
    );
  }

  if (draftsToSave > 0) {
    const noun = draftsToSave === 1 ? "document" : "documents";
    const it = draftsToSave === 1 ? "it" : "them";
    return (
      ` You have ${draftsToSave} ${noun} here that you can still save — download ${it} now,` +
      " because this room's documents are erased when the consultation ends." +
      " Anything you save is an unsigned working copy, not a signed document."
    );
  }

  if (lawyerOnly > 0) {
    // Previously "stays with your lawyer", which is no longer true of anyone: the purge takes
    // the lawyer's copy as well. Saying otherwise would tell a client their document is safely
    // held when it is about to be destroyed.
    const shared = lawyerOnly === 1 ? "The document" : "The documents";
    const is = lawyerOnly === 1 ? "is" : "are";
    return (
      ` ${shared} shared here ${is} erased when the consultation ends — neither you nor your` +
      " lawyer will be able to open them afterwards."
    );
  }

  return "";
}
