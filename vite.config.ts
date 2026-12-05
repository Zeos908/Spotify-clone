import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// `base: './'` keeps the build portable, so it can be served from any
// sub-path (GitHub Pages, a folder on a static host, etc.).
export default defineConfig({
  base: './',
  plugins: [react()],
  test: {
    environment: 'jsdom',
    // The desktop app in desktop/ has its own tests (node --test).
    include: ['src/**/*.test.ts'],
  },
})
