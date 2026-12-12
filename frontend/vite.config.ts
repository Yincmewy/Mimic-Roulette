import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { soundbank } from './scripts/soundbank'

export default defineConfig(({ mode }) => {
  const aiTarget = loadEnv(mode, '.', 'VITE_AI_BRAIN_URL').VITE_AI_BRAIN_URL || 'http://127.0.0.1:8001'
  return {
    plugins: [react(), tailwindcss(), soundbank()],
    server: {
      host: true,
      port: 5173,
      // 联调：REST /api/** 代理到 Spring Boot（USE_MOCK=false 时生效）
      proxy: {
        '/api': {
          target: 'http://localhost:8080',
          changeOrigin: true,
        },
        '/tts': { target: aiTarget, changeOrigin: true },
        '/static/audio': { target: aiTarget, changeOrigin: true },
      },
    },
  }
})
