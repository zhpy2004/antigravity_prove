import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginReact from 'eslint-plugin-react'
import eslintPluginReactHooks from 'eslint-plugin-react-hooks'
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh'

const localPlugin = {
  rules: {
    'imports-first': {
      meta: {
        type: 'problem',
        docs: { description: 'Require import declarations to precede non-import statements.' },
        schema: []
      },
      create(context) {
        return {
          Program(node) {
            let seenNonImport = false
            for (const stmt of node.body) {
              if (stmt.type === 'ImportDeclaration' || stmt.type === 'TSImportEqualsDeclaration') {
                if (seenNonImport) {
                  context.report({
                    node: stmt,
                    message: 'Import declarations must appear before any non-import statements.'
                  })
                }
              } else if (!(
                stmt.type === 'ExpressionStatement' && typeof stmt.directive === 'string'
              )) {
                seenNonImport = true
              }
            }
          }
        }
      }
    },
    'no-inline-import-type': {
      meta: {
        type: 'problem',
        docs: { description: 'Require top-level import type instead of inline import() types.' },
        schema: []
      },
      create(context) {
        return {
          TSImportType(node) {
            context.report({
              node,
              message: 'Use a top-level import type declaration instead of an inline import() type.'
            })
          }
        }
      }
    },
    'no-lazy-dotall-regex': {
      meta: {
        type: 'problem',
        docs: {
          description:
            'Disallow unguarded lazy [\\s\\S]*? regexes in main-process code to avoid O(n^2) stalls.'
        },
        schema: []
      },
      create(context) {
        return {
          Literal(node) {
            if (!node.regex) return
            if (/\[\\s\\S\]\*\?|\[\\S\\s\]\*\?/.test(node.regex.pattern)) {
              context.report({
                node,
                message:
                  'Avoid unguarded lazy [\\s\\S]*? regexes in main-process code; use linear indexOf or line-bounded matching.'
              })
            }
          }
        }
      }
    }
  }
}

export default defineConfig(
  { ignores: ['**/node_modules', '**/dist', '**/out'] },
  tseslint.configs.recommended,
  eslintPluginReact.configs.flat.recommended,
  eslintPluginReact.configs.flat['jsx-runtime'],
  {
    settings: {
      react: {
        version: 'detect'
      }
    }
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': eslintPluginReactHooks,
      'react-refresh': eslintPluginReactRefresh
    },
    rules: {
      ...eslintPluginReactHooks.configs.recommended.rules,
      ...eslintPluginReactRefresh.configs.vite.rules
    }
  },
  {
    // Tests, fixtures and the plain-JS agyhost script: untyped JSON wire data is the norm here.
    files: ['test/**/*.{ts,tsx,mjs}', '**/*.mjs'],
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-explicit-any': 'off'
    }
  },
  {
    // Plugin code (external directory and the fake test plugin) may only touch the public plugin API,
    // so it keeps working when the app internals change.
    files: ['private-plugins/**/*.{ts,tsx}', 'test/fixtures/plugins/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex:
                '(^|/)src/(?!(shared/plugin-api|shared/types|main/plugins/types|renderer/src/plugins/api|renderer/src/plugins/PluginProvider)(\\.tsx?)?$)',
              message:
                'Plugins may only import the public plugin API: src/shared/plugin-api, src/shared/types, src/main/plugins/types, src/renderer/src/plugins/api, src/renderer/src/plugins/PluginProvider.'
            },
            {
              regex: '^@renderer(/|$)(?!plugins/(api|PluginProvider)(\\.tsx?)?$)',
              message:
                'Plugins may only import @renderer/plugins/api and @renderer/plugins/PluginProvider from the renderer.'
            }
          ]
        }
      ]
    }
  },
  {
    files: ['**/*.{ts,tsx,js,mjs,cjs}'],
    plugins: { local: localPlugin },
    rules: {
      'local/imports-first': 'error'
    }
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { local: localPlugin },
    rules: {
      'local/no-inline-import-type': 'error'
    }
  },
  {
    files: ['src/main/**/*.{ts,tsx}'],
    plugins: { local: localPlugin },
    rules: {
      'local/no-lazy-dotall-regex': 'error'
    }
  },
  eslintConfigPrettier
)
