import js from '@eslint/js';
import globals from 'globals';

// Correctness rules only: formatting is Prettier's job (npm run format).
export default [
  {
    ignores: [
      'dist/',
      'output/',
      'node_modules/',
      'public/',
      'docs/',
      'references/',
      'test-results/',
      'playwright-report/',
      // Local tool state (gitignored).
      '.npm-cache/',
      '.studio/',
      '.repowise/',
      '.playwright-cli/',
      '.playwright-mcp/',
    ],
  },
  js.configs.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // `catch {}` is the deliberate idiom for storage that may be unavailable.
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  // Game scripts: IIFEs that run as plain browser scripts (imported by Vite for
  // their side effects) and as CommonJS modules in the node tests.
  {
    files: ['src/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, ...globals.commonjs },
    },
  },
  // Browser ES modules bundled by Vite (import.meta.env is available).
  {
    files: ['src/**/*.mjs'],
    languageOptions: { sourceType: 'module', globals: globals.browser },
  },
  // Node unit tests and command-line tools.
  {
    files: ['tests/**/*.cjs', 'tools/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
  // Playwright specs run in node; page.evaluate() callbacks run in the page.
  {
    files: ['tests/e2e/**/*.{js,mjs}'],
    languageOptions: { sourceType: 'module', globals: { ...globals.node, ...globals.browser } },
  },
  // Tooling configuration.
  {
    files: ['*.config.{js,mjs}'],
    languageOptions: { sourceType: 'module', globals: globals.node },
  },
];
