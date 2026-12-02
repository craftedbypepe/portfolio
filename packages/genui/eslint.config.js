import react from '@portfolio/config/eslint-react';

export default [
  ...react,
  { ignores: ['dist/**'] },
  {
    // A library, not an app module: renderer maps sit next to components and are never hot-reloaded.
    files: ['src/react/**'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
];
