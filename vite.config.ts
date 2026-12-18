import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// GitHub Pages: il sito viene servito da https://umbylyno.github.io/cral-cinema/
export default defineConfig({
  base: '/cral-cinema/',
  plugins: [react(), tailwindcss()],
})
