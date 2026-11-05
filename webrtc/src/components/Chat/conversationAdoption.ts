// Puts a chat someone started from another app, such as the MoreInLaw phone app, into the
// Messages list. This runs when the user receives a message from someone they have no
// conversation with yet. If it fails, that chat never appears in the list. A message from
// another client, or from someone with no account here, is meant to stay out.
import api, { extractApiErrorCode } from "../Utils/apiClient";

export type AdoptionResult = "listed" | "refused" | "failed";

const settled = new Map<string, AdoptionResult>();
const inFlight = new Map<string, Promise<AdoptionResult>>();

/**
 * Makes sure the server has a conversation with this person, which is what the Messages list
 * is built from. The server decides who may chat (accounts here, lawyer↔lawyer or
 * lawyer↔client), so a refusal is final for the sign-in; an outage is retried next time.
 */
export function adoptConversation(ownNpub: string, peerNpub: string): Promise<AdoptionResult> {
  const key = `${ownNpub}:${peerNpub}`;
  const known = settled.get(key);
  if (known) return Promise.resolve(known);
  const pending = inFlight.get(key);
  if (pending) return pending;

  const attempt = api
    .get(`/api/chat/conversations/with/${peerNpub}`)
    .then((): AdoptionResult => "listed")
    .catch((err): AdoptionResult => (extractApiErrorCode(err) === "FORBIDDEN" ? "refused" : "failed"))
    .then((result) => {
      if (inFlight.get(key) === attempt) {
        inFlight.delete(key);
        if (result !== "failed") settled.set(key, result);
      }
      return result;
    });
  inFlight.set(key, attempt);
  return attempt;
}

export function resetConversationAdoption(): void {
  settled.clear();
  inFlight.clear();
}
