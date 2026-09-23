/**
 * What to tell someone about the room's documents as they leave it.
 *
 * **Access to a room's documents ends with the consultation, for everyone — including the
 * lawyer who owns the room.** `end_session_for_room` bumps the session epoch and withdraws
 * every document of the session that just ended
 * (`services::session_document_lifecycle::withdraw_ended_session`), which puts them beyond
 * every read path immediately. The bytes are erased later, on the schedule the storage
 * bucket's retention policy permits.
 *
 * The wording below says "no longer available", never "erased": the second is a claim about
 * destruction the storage layer will not honour on request, and a platform holding privileged
 * material should not tell a client their document is gone while it demonstrably is not.
 *
 * That is why the lawyer is warned too. This module used to return "" for them, on the
 * reasoning that the room was theirs and so were its files for as long as it existed — true
 * when they stayed reachable for two years, and misleading now that ending the session closes
 * them off. The lawyer is the one person who can save *everything*, and usually the one who
 * ends the session.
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

  // The lawyer can save every document here, so there is one thing worth saying: ending the
  // session puts them out of reach. Said plainly, because they usually end it.
  if (isOwningLawyer) {
    if (draftsToSave === 0) return "";
    const noun = draftsToSave === 1 ? "document" : "documents";
    const it = draftsToSave === 1 ? "it" : "them";
    return (
      ` This room has ${draftsToSave} ${noun}. Download ${it} before the session ends —` +
      " nobody can open this room's documents once it does, including you."
    );
  }

  if (draftsToSave > 0) {
    const noun = draftsToSave === 1 ? "document" : "documents";
    const it = draftsToSave === 1 ? "it" : "them";
    return (
      ` You have ${draftsToSave} ${noun} here that you can still save — download ${it} now,` +
      " because this room's documents are no longer available to anyone once the consultation" +
      " ends. Anything you save is an unsigned working copy, not a signed document."
    );
  }

  if (lawyerOnly > 0) {
    // Previously "stays with your lawyer", which is no longer true of anyone: the withdrawal
    // closes the lawyer's access too. Saying otherwise would tell a client their document is
    // still on hand for someone when it is not.
    const shared = lawyerOnly === 1 ? "The document" : "The documents";
    const is = lawyerOnly === 1 ? "is" : "are";
    return (
      ` ${shared} shared here ${is} closed off when the consultation ends — neither you nor` +
      " your lawyer will be able to open them afterwards."
    );
  }

  return "";
}
