import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  // `src/mls-wasm-pkg` is wasm-pack output: gitignored, rewritten by every `npm run
  // build:mls`, and not ours to style. Linting it reported errors that appeared and vanished
  // with rebuilds rather than with edits, which reads as the branch having broken something.
  // .remember holds a Claude plugin's temp files, not app code; one broke lint and blocked a push.
  { ignores: ['dist', 'dist-netlab', 'netlab-report', 'netlab-results', 'src/mls-wasm-pkg', '.remember'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
    },
  },
  {
    // Last on purpose: flat config is order-sensitive and the block above re-enables the
    // recommended rules for every .ts file, so an override placed ahead of it is silently
    // undone. `--print-config` is the way to confirm which one won.
    //
    // The mls-wasm verify scripts are standalone Node harnesses that round-trip real Nostr
    // relays — run by hand and by the mls-wasm CI job, never bundled, and outside
    // `tsconfig.app.json`, so `tsc -b` does not see them either. They carry wasm and relay
    // payloads whose shapes belong to another crate; `any` is the honest type there, and
    // inventing interfaces to satisfy the rule would assert a contract we do not own.
    files: ['mls-wasm/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
)
