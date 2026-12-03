import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { pluginAliases } from './src/shared/plugin-build'

const plugins = pluginAliases(process.env, __dirname)

export default defineConfig({
  main: {
    resolve: {
      alias: {
        '@plugins/main': plugins.main
      }
    }
  },
  preload: {},
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@plugins/renderer': plugins.renderer
      }
    },
    plugins: [react()]
  }
})
