// Pinned so a UTC-vs-local mix-up fails here the way it fails for a lawyer in Manila; under
// UTC the two agree and the bug hides. Set in the config because workers inherit the real
// environment, while a test file only gets a copy of process.env.
process.env.TZ = process.env.TZ || 'Asia/Manila';

module.exports = {
  testEnvironment: 'jsdom',
  roots: ['<rootDir>/src'],
  setupFiles: ['<rootDir>/src/test/polyfills.ts'],
  setupFilesAfterEnv: ['<rootDir>/src/setupTests.ts'],
  transform: {
    '^.+\\.(ts|tsx)$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.app.json' }],
    // Needed for the ESM-only `.js` in node_modules that `transformIgnorePatterns` below
    // un-ignores. Without a `.js` transformer those files reach the CommonJS runtime verbatim
    // and throw "Cannot use import statement outside a module". `allowJs` lets ts-jest handle
    // them without pulling in babel.
    '^.+\\.(js|mjs)$': [
      'ts-jest',
      { tsconfig: '<rootDir>/tsconfig.app.json', diagnostics: false, allowJs: true },
    ],
  },
  // nostr-tools and its @noble/@scure dependencies ship untransformed ESM, which Jest can't
  // parse under the default "ignore all of node_modules" rule. Any suite whose import graph
  // reaches them dies at parse time -- that is why RouteGuards.test.tsx (via ProtectedRoute ->
  // silentReauth) failed before this was added.
  //
  // quill (and its own ESM-only deps) joined the list once SessionDocuments started importing
  // Quill directly for rich-text session documents. Suites that mock QuillEditor no longer
  // dodge Quill, because SessionPage now reaches it by a second path -- mocking every such
  // path per-suite is a landmine, so transform it once here instead.
  transformIgnorePatterns: [
    '/node_modules/(?!(nostr-tools|@noble|@scure|quill|quill-delta|parchment|lodash-es|eventemitter3)/)',
  ],
  moduleNameMapper: {
    '\\.(css|less|scss|sass)$': '<rootDir>/src/test/styleMock.ts',
    // Same problem as the styles above: Vite resolves an image import to a URL string, while
    // Jest reads the file's bytes and tries to parse them as JS — which fails the whole suite
    // at load, not just one assertion. PaymentModal's btcpay logo is the only image import in
    // src/, and it made that component impossible to mount in a test until this was added.
    '\\.(png|jpe?g|gif|svg|webp|avif)$': '<rootDir>/src/test/styleMock.ts',
    // Vite `?url` asset imports and the generated wasm-pack glue can't load in
    // jsdom; stub them so import graphs that touch them (e.g. useChat ->
    // mlsChatSocket -> mlsEngine, NoiseSuppression) stay loadable.
    '[?&]url$': '<rootDir>/src/test/wasmUrlMock.ts',
    'mls-wasm-pkg/mls_wasm\\.js$': '<rootDir>/src/test/mlsWasmMock.ts',
    // `config/api.ts` reads Vite's `import.meta.env`, which Jest's CommonJS runtime can't
    // parse. Swap in static dev defaults.
    '^.*/config/api$': '<rootDir>/src/test/apiConfigMock.ts',
    '^virtual:oss-notices$': '<rootDir>/src/test/ossNoticesMock.ts',
  },
  testPathIgnorePatterns: ['/node_modules/', '/dist/'],
  clearMocks: true,
};