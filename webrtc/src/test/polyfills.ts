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