import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  // Reuse the web app's public Supabase values from the repository-level
  // environment files; only VITE_/NEXT_PUBLIC_ variables are exposed.
  envDir: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [react()],
  envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 4173,
    strictPort: true,
  },
})
