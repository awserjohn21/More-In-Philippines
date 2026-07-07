module.exports = {
  testEnvironment: 'jsdom',
  roots: ['<rootDir>/src'],
  setupFiles: ['<rootDir>/src/test/polyfills.ts'],
  setupFilesAfterEnv: ['<rootDir>/src/setupTests.ts'],
  transform: {
    '^.+\\.(ts|tsx)$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.app.json' }],
  },
  moduleNameMapper: {
    '\\.(css|less|scss|sass)$': '<rootDir>/src/test/styleMock.ts',
    // Vite `?url` asset imports and the generated wasm-pack glue can't load in
    // jsdom; stub them so import graphs that touch them (e.g. useChat ->
    // mlsChatSocket -> mlsEngine, NoiseSuppression) stay loadable.
    '\\?url$': '<rootDir>/src/test/wasmUrlMock.ts',
    'mls-wasm-pkg/mls_wasm\\.js$': '<rootDir>/src/test/mlsWasmMock.ts',
  },
  testPathIgnorePatterns: ['/node_modules/', '/dist/'],
  clearMocks: true,
};