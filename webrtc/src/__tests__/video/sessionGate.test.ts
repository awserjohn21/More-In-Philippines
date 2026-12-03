// A session's shared notes, chat and video link must open only for the session running now, so
// one client of a lawyer never sees the client before or after them in the same room. This runs
// when the user opens a consultation; the symptom would be "I could see another client's notes".
import { createRequire } from 'module';

interface SessionRef {
  roomId: string;
  epoch: number;
}
interface SessionGate {
  parseDocName(name: string): SessionRef | null;
  parsePeerId(id: string | null | undefined): SessionRef | null;
  docsOfEndedSessions(docNames: Iterable<string>, roomId: string, currentEpoch: number): string[];
}

const gate = createRequire(__filename)('../../../session-gate.cjs') as SessionGate;

describe('parseDocName', () => {
  it('reads the room and the session from every document kind', () => {
    expect(gate.parseDocName('42-7')).toEqual({ roomId: '42', epoch: 7 });
    expect(gate.parseDocName('42-7-doc-3')).toEqual({ roomId: '42', epoch: 7 });
    expect(gate.parseDocName('42-7-updoc-11')).toEqual({ roomId: '42', epoch: 7 });
  });

  it('refuses names that carry no session', () => {
    expect(gate.parseDocName('42')).toBeNull();
    expect(gate.parseDocName('default')).toBeNull();
    expect(gate.parseDocName('default-room')).toBeNull();
    expect(gate.parseDocName('42-7-other-1')).toBeNull();
    expect(gate.parseDocName('')).toBeNull();
  });
});

describe('parsePeerId', () => {
  it('reads the room and the session from a peer id', () => {
    expect(gate.parsePeerId('42-7-0f8fad5b-d9cb-469f-a165-70867728950e')).toEqual({ roomId: '42', epoch: 7 });
  });

  it('refuses a bare uuid or nothing', () => {
    expect(gate.parsePeerId('0f8fad5b-d9cb-469f-a165-70867728950e')).toBeNull();
    expect(gate.parsePeerId(null)).toBeNull();
    expect(gate.parsePeerId(undefined)).toBeNull();
  });
});

describe('docsOfEndedSessions', () => {
  it('picks the earlier sessions of the room and keeps the current one', () => {
    const names = ['42-6', '42-6-doc-1', '42-6-updoc-2', '42-7', '42-7-doc-1'];
    expect(gate.docsOfEndedSessions(names, '42', 7).sort()).toEqual(['42-6', '42-6-doc-1', '42-6-updoc-2']);
  });

  it('never touches another room whose number starts the same', () => {
    expect(gate.docsOfEndedSessions(['12-1', '123-1', '1-1'], '12', 5)).toEqual(['12-1']);
  });

  it('leaves names it cannot read alone', () => {
    expect(gate.docsOfEndedSessions(['default', '42'], '42', 9)).toEqual([]);
  });
});
