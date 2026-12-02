// Shared ESLint flat config for TypeScript packages.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'coverage/**', 'storybook-static/**'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // Mastra's ee/ directories are under a separate enterprise licence, not Apache-2.0 (SF-06 item 6).
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@mastra/*/ee', '@mastra/*/ee/*', '@mastra/*/*/ee', '@mastra/*/*/ee/*'],
              message: 'Mastra ee/ code is not Apache-2.0; do not import it.',
            },
          ],
        },
      ],
    },
  },
  {
    // Tests may assert presence with `!` after checking it.
    files: ['**/*.test.ts', '**/*.test.tsx'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
);
