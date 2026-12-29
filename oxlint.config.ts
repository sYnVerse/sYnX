import path from 'node:path';
import { defineConfig } from 'oxlint';

// `ignorePatterns` is rooted at this config file's directory, so ignoring
// `mobile/**` unconditionally would also skip every file when mobile runs
// `oxlint --config ../oxlint.config.ts --type-aware .` from `mobile/` or a
// subdirectory inside `mobile/`.
const mobileDirRelativeCwd = path.relative(
  path.resolve(import.meta.dirname, 'mobile'),
  path.resolve(process.cwd()),
);
const isMobileWorkspace =
  mobileDirRelativeCwd === '' ||
  (!mobileDirRelativeCwd.startsWith('..') && !path.isAbsolute(mobileDirRelativeCwd));

export default defineConfig({
  options: {
    typeAware: true,
  },
  plugins: ['eslint', 'typescript', 'oxc', 'react', 'jsx-a11y', 'import', 'vitest'],
  categories: {
    correctness: 'error',
    suspicious: 'warn',
  },
  ignorePatterns: [
    '**/.react-router/**',
    'build/**',
    'web/build/**',
    'web/public/build/**',
    'public/build/**',
    '**/.wrangler/**',
    '.cache/**',
    'node_modules/**',
    '**/node_modules/**',
    'graphify-out/**',
    '.artifacts/**',
    'backend/worker-configuration.d.ts',
    'worker-configuration.d.ts',
    'test-results/**',
    'playwright-report/**',
    'mobile/dist/**',
    'mobile/.expo/**',
    'mobile/android/**',
    'mobile/ios/**',
    'mobile/src/shared/**',
    // Root `npm run lint` skips `mobile/`; mobile runs its own lint check via
    // `npm --workspace=mobile run lint`.
    ...(isMobileWorkspace ? [] : ['mobile/**']),
  ],
  env: {
    browser: true,
    es2022: true,
  },
  settings: {
    react: {
      formComponents: ['Form'],
      linkComponents: [
        { name: 'Link', linkAttribute: 'to' },
        { name: 'NavLink', linkAttribute: 'to' },
      ],
    },
  },
  rules: {
    // React 19 automatic JSX runtime (`"jsx": "react-jsx"`).
    'react/react-in-jsx-scope': 'off',
    // TypeScript handles module resolution and namespace/default/named checks,
    // and import/namespace is expensive across React Native imports.
    'import/named': 'off',
    'import/namespace': 'off',
    'import/default': 'off',
    'import/no-named-as-default-member': 'off',
    'typescript/no-empty-object-type': ['error', { allowInterfaces: 'with-single-extends' }],
    'typescript/no-explicit-any': 'error',
    // Staged to warn while pre-existing async/stringification debt is burned down incrementally.
    'typescript/no-floating-promises': 'warn',
    'typescript/no-base-to-string': 'warn',
    // Strict React Compiler & Hooks rules (replaces eslint-plugin-react-hooks).
    'react/rules-of-hooks': 'error',
    'react/set-state-in-effect': 'error',
    'react/purity': 'error',
    'react/incompatible-library': 'error',
    'react/unsupported-syntax': 'error',
    // Accessibility rules previously enforced as errors.
    'jsx-a11y/click-events-have-key-events': 'error',
    'jsx-a11y/no-static-element-interactions': 'error',
    'jsx-a11y/no-noninteractive-element-interactions': 'error',
    'jsx-a11y/label-has-associated-control': 'error',
    'jsx-a11y/no-autofocus': 'error',
    // Staged to warn for pre-existing web role/label markup; changing divs to <dialog>
    // or adding aria-labels is out of scope for the linter migration.
    'jsx-a11y/prefer-tag-over-role': 'warn',
    'jsx-a11y/control-has-associated-label': 'warn',
    // Vitest rules tailored for existing test conventions.
    'vitest/valid-expect': ['error', { maxArgs: 2 }],
    'vitest/require-mock-type-parameters': 'off',
    'vitest/no-conditional-expect': 'warn',
    'vitest/valid-title': 'off',
    'vitest/require-to-throw-message': 'off',
    'vitest/expect-expect': ['error', { assertFunctionNames: ['expect', 'expect*', 'assert*'] }],
  },
  overrides: [
    {
      files: [
        'scripts/**/*.{js,mjs}',
        '.github/scripts/**/*.{js,mjs}',
        '*.config.{js,ts}',
        'web/*.config.{js,ts}',
        'e2e/*.config.{js,ts}',
        'mobile/scripts/**/*.js',
        'mobile/*.config.js',
      ],
      env: {
        node: true,
      },
    },
    {
      files: ['mobile/**/*.{ts,tsx}'],
      rules: {
        // Web HTML jsx-a11y rules do not apply to React Native components or custom `role` props.
        'jsx-a11y/aria-role': 'off',
        'jsx-a11y/no-autofocus': 'off',
        'jsx-a11y/click-events-have-key-events': 'off',
        'jsx-a11y/no-static-element-interactions': 'off',
        'jsx-a11y/no-noninteractive-element-interactions': 'off',
        'jsx-a11y/label-has-associated-control': 'off',
        'jsx-a11y/prefer-tag-over-role': 'off',
        'jsx-a11y/control-has-associated-label': 'off',
      },
    },
    {
      files: ['test/**/*.ts', 'e2e/**/*.ts'],
      rules: {
        'typescript/no-explicit-any': 'off',
      },
    },
  ],
});
