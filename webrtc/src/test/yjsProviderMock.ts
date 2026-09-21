/**
 * Test double for `Utils/yjsProvider`'s `createAuthedProvider`.
 *
 * The previous inline mock returned `on: jest.fn()`, so the `sync` event never fired and
 * `SessionDocuments` never populated its list — meaning no test in the repo could render a
 * document row at all, and every list-level assertion was quietly impossible. That gap is why
 * a CORS fault that broke binary upload outright shipped through a fully green suite.
 *
 * This keeps a real `Y.Doc` per document name, so a test seeds the same CRDT the component
 * reads and then drives the handshake itself with `emitSync()`.
 */
import * as Y from "yjs";

type SyncHandler = (isSynced: boolean) => void;

export interface MockProvider {
  on: (event: string, handler: SyncHandler) => void;
  off: (event: string, handler: SyncHandler) => void;
  destroy: () => void;
  disconnect: () => void;
  /**
   * Enough of a y-protocols Awareness for `QuillBinding` to attach and, crucially, detach.
   * `{}` was enough to construct the binding and threw `awareness.off is not a function` on
   * destroy — which surfaces at unmount, so a test could pass its assertions and still fail.
   */
  awareness: {
    on: (event: string, handler: (...args: unknown[]) => void) => void;
    off: (event: string, handler: (...args: unknown[]) => void) => void;
    getStates: () => Map<number, unknown>;
    getLocalState: () => Record<string, unknown> | null;
    setLocalStateField: (field: string, value: unknown) => void;
    clientID: number;
  };
  url: string;
}

/** Every doc the component asked for, keyed by the Yjs document name. */
const docs = new Map<string, Y.Doc>();
/** Sync handlers per document name, so one name can be synced without touching the others. */
const handlers = new Map<string, Set<SyncHandler>>();

/** The `Y.Doc` for a name, created on demand — tests seed through this before rendering. */
export function mockYDoc(name: string): Y.Doc {
  let doc = docs.get(name);
  if (!doc) {
    doc = new Y.Doc();
    docs.set(name, doc);
  }
  return doc;
}

/**
 * Seeds a room's document list. `name` is `${room}-${epoch}`, matching the component's own
 * room-level doc name.
 */
export function seedSessionDocs(name: string, metas: unknown[]): void {
  mockYDoc(name).getArray("sessionDocs").push(metas);
}

/** Seeds one document's body text, under `${room}-${epoch}-doc-${id}` or `-updoc-`. */
export function seedDocBody(name: string, text: string): void {
  mockYDoc(name).getText("body").insert(0, text);
}

/**
 * Fires `sync` for one document name, or for every one when omitted. The component only reads
 * state on a truthy sync, so nothing renders until a test calls this.
 */
export function emitSync(name?: string, isSynced = true): void {
  const names = name ? [name] : [...handlers.keys()];
  for (const n of names) {
    for (const handler of handlers.get(n) ?? []) handler(isSynced);
  }
}

/** Clear between tests — module state outlives a single `render`. */
export function resetYjsProviderMock(): void {
  for (const doc of docs.values()) doc.destroy();
  docs.clear();
  handlers.clear();
}

/**
 * Drop-in for `createAuthedProvider`. Applies the seeded doc's state into the doc the
 * component just constructed, so a component-owned `Y.Doc` still sees seeded content.
 */
export function createAuthedProvider(room: string, doc: Y.Doc): MockProvider {
  const seeded = docs.get(room);
  if (seeded && seeded !== doc) {
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(seeded));
  }
  // Later writes by the component should be visible to a test reading the seeded doc, and
  // vice versa, so keep the two in step for the life of the provider.
  docs.set(room, doc);

  return {
    on: (event, handler) => {
      if (event !== "sync") return;
      let set = handlers.get(room);
      if (!set) {
        set = new Set();
        handlers.set(room, set);
      }
      set.add(handler);
    },
    off: (event, handler) => {
      if (event !== "sync") return;
      handlers.get(room)?.delete(handler);
    },
    destroy: () => {},
    disconnect: () => {},
    awareness: {
      on: () => {},
      off: () => {},
      getStates: () => new Map(),
      getLocalState: () => null,
      setLocalStateField: () => {},
      clientID: 1,
    },
    url: `ws://mock/${room}`,
  };
}
