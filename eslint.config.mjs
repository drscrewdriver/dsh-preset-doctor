/**
 * ESLint flat config (ESLint 9 + typescript-eslint), aligned with the sibling
 * DSH plugin repos. The host here is plain JS (no build step): src/, tests/ and
 * scripts/ are JS/MJS and take the js.recommended baseline. The TypeScript
 * baseline is wired for the day a .ts file lands in this repo.
 */
import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// Repo convention: unused vars/params are errors, underscore prefix exempts.
const unusedVars = ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }]

export default tseslint.config(
  {
    ignores: ['node_modules/', 'lib/', 'dist/', 'coverage/', 'tests/fixtures/', '.local/', '*.tgz'],
  },
  js.configs.recommended,
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: { 'no-unused-vars': unusedVars },
  },
  ...tseslint.configs.recommended.map((cfg) => ({ ...cfg, files: ['**/*.ts', '**/*.tsx'] })),
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { globals: { ...globals.node } },
    rules: { '@typescript-eslint/no-unused-vars': unusedVars },
  },
)
