import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  // Relative: the same build works on this computer (/) and through the website (/dashboard/).
  base: './',
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 8788,
    proxy: { '/api': process.env.OCM_BACKEND_URL ?? process.env.FAM_BACKEND_URL ?? 'http://127.0.0.1:8787' },
  },
})
