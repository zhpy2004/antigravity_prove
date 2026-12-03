import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginReact from 'eslint-plugin-react'
import eslintPluginReactHooks from 'eslint-plugin-react-hooks'
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh'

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
  eslintConfigPrettier
)
