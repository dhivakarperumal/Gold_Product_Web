import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const apiUrl = loadEnv(mode, process.cwd(), 'VITE_').VITE_API_URL || 'http://localhost:5000/api'

  return {
    plugins: [react(),tailwindcss()],
    server: {
      proxy: {
        '/api': {
          target: apiUrl.replace(/\/api\/?$/, ''),
          changeOrigin: true,
        },
      },
    },
  }
})
