import { defineConfig } from 'vite'

export default defineConfig({
  // Relative URLs, so the site works from any path GitHub Pages serves it at.
  base: './',
  build: { chunkSizeWarningLimit: 1200 },
})
