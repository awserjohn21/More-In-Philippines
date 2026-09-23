import { TextDecoder, TextEncoder } from 'util';

// Jest may miss these browser APIs, so we provide them for test runs.
Object.defineProperty(globalThis, 'TextEncoder', {
  writable: true,
  value: TextEncoder,
});

// Keep TextDecoder available anywhere the test environment expects it.
Object.defineProperty(globalThis, 'TextDecoder', {
  writable: true,
  value: TextDecoder,
});

// jsdom has no Web Audio worklet API, and @sapphi-red/web-noise-suppressor
// subclasses AudioWorkletNode at module scope — so merely importing anything
// that reaches NoiseSuppression.ts (SessionPage -> DeviceSettingsDialog) threw
// before a single test ran. A bare stub is enough: no test drives real audio
// processing, and browsers supply the real class in production.
if (typeof (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode !== 'function') {
  Object.defineProperty(globalThis, 'AudioWorkletNode', {
    writable: true,
    value: class AudioWorkletNode {
      port = { postMessage: () => {}, onmessage: null };
      connect() { return this; }
      disconnect() {}
    },
  });
}

// jsdom doesn't expose structuredClone even though Node does; fake-indexeddb
// (used to test the IndexedDB chat cache) needs it to clone stored values.
// Our cached values are plain JSON-safe objects, so a JSON round-trip is a
// faithful enough clone for test purposes; real browsers/WebViews have the
// native implementation, so production code never touches this polyfill.
if (typeof globalThis.structuredClone !== 'function') {
  Object.defineProperty(globalThis, 'structuredClone', {
    writable: true,
    value: (value: unknown) => JSON.parse(JSON.stringify(value)),
  });
}

// jsdom has no createImageBitmap -- AttachmentBubble.tsx's image/video decode path
// (decodeImageBitmap / extractVideoPosterBitmap) calls it directly on a Blob. Tests that
// exercise the withdrawn/restore/error branches for image attachments need a stub that
// resolves rather than throws "createImageBitmap is not a function"; no test asserts on
// real pixel data, so a minimal fake bitmap is sufficient.
if (typeof (globalThis as { createImageBitmap?: unknown }).createImageBitmap !== 'function') {
  Object.defineProperty(globalThis, 'createImageBitmap', {
    writable: true,
    value: async () => ({ width: 1, height: 1, close: () => {} }),
  });
}

// jsdom's Blob predates Blob.arrayBuffer(), which webmDuration.ts uses to read a recording's
// header. Without it the module's own catch swallows a TypeError and returns the blob
// unpatched -- so every test would "pass" the failure path and none would exercise the parse.
// FileReader is what jsdom does implement, so the polyfill goes through it.
if (typeof Blob !== 'undefined' && typeof Blob.prototype.arrayBuffer !== 'function') {
  Object.defineProperty(Blob.prototype, 'arrayBuffer', {
    writable: true,
    value(this: Blob) {
      return new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(this);
      });
    },
  });
}