import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// SPA con rutas reales (/mostrador, /repartidor, /admin): Vercel reescribe todo a index.html
export default defineConfig({
  base: '/',
  plugins: [react()],
  server: { host: true, port: 5173 },
  build: {
    rollupOptions: {
      output: {
        manualChunks: { react: ['react', 'react-dom', 'react-router-dom'], supabase: ['@supabase/supabase-js'] },
      },
    },
  },
})
