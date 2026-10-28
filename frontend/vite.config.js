import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    // Two pages: the public reader at / and the editor area at /admin/ (#87).
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        admin: fileURLToPath(new URL('./admin/index.html', import.meta.url)),
      },
    },
  },
  server: {
    // Forward /api/* to FastAPI in dev so the browser sees one origin (no CORS setup needed).
    proxy: {
      '/api': 'http://localhost:5001',
    },
  },
})
