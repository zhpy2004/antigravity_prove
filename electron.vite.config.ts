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
    // IPv4 loopback: "localhost" binds ::1, which some VPN/firewall software blocks (blank window).
    server: { host: '127.0.0.1' },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@plugins/renderer': plugins.renderer
      }
    },
    plugins: [react()]
  }
})
