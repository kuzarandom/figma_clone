import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      'fig-kiwi': fileURLToPath(new URL('./node_modules/fig-kiwi/dist/index.esm.js', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
  },
})
