import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Forward /api/* to FastAPI in dev so the browser sees one origin (no CORS setup needed).
    proxy: {
      '/api': 'http://localhost:5001',
    },
  },
})
