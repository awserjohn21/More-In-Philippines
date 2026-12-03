// Ties a consultation's shared notes, chat and video link to the one session running in the
// lawyer's room, so a client cannot open the session of the client before or after them. This
// runs when the user opens a consultation; refused, they wait at "Waiting to join" until the
// lawyer admits them, and after the session ends its notes are gone for everyone.
//
// Shared by yjs-server.cjs and peerjs-server.cjs. Pure on purpose: both servers are single files
// with no test harness of their own, and this is the part a test must pin down.

/** `<room>-<epoch>`, `<room>-<epoch>-doc-<n>` or `<room>-<epoch>-updoc-<n>`. */
const DOC_NAME_RE = /^(\d+)-(\d+)(?:-(?:doc|updoc)-\d+)?$/;
/** `<room>-<epoch>-<uuid>`. */
const PEER_ID_RE = /^(\d+)-(\d+)-([0-9a-fA-F-]{36})$/;

const toRef = (m) => (m ? { roomId: m[1], epoch: Number(m[2]) } : null);

const parseDocName = (name) => toRef(DOC_NAME_RE.exec(name ?? ''));

const parsePeerId = (id) => toRef(PEER_ID_RE.exec(id ?? ''));

/** The names among `docNames` that belong to an earlier session of `roomId`. */
const docsOfEndedSessions = (docNames, roomId, currentEpoch) => {
  const ended = [];
  for (const name of docNames) {
    const ref = parseDocName(name);
    if (ref && ref.roomId === roomId && ref.epoch < currentEpoch) ended.push(name);
  }
  return ended;
};

module.exports = { parseDocName, parsePeerId, docsOfEndedSessions };
