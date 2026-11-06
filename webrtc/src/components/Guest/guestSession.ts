// Where the browser remembers that the current session came from a lawyer's guest link. If it
// is lost, a guest in the room stops pinging and is dropped 10 minutes later.
// This runs when a guest joins through a link and while they are in the room.

/** Marks this browser's session as a guest one, for the renew ping in the room. */
export const GUEST_SESSION_KEY = "moreinlaw.guestSession";
