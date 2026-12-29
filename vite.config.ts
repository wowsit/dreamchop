import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// The browser can't talk to YouTube & co. directly, so the dev server forwards
// /cobalt/* to a Cobalt instance (https://github.com/imputnet/cobalt).
// The API key (if your instance needs one) is added here, never in the browser.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const target = env.COBALT_URL || 'http://localhost:9000'
  const apiKey = env.COBALT_API_KEY
  // Optional stem splitter (Demucs), see stems/docker-compose.yml.
  const stemsTarget = env.STEMS_URL || 'http://localhost:9100'

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        '/stems': {
          target: stemsTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/stems/, '') || '/',
        },
        '/cobalt': {
          target,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/cobalt/, '') || '/',
          configure: (proxy) => {
            proxy.on('proxyReq', (req) => {
              if (apiKey) req.setHeader('Authorization', `Api-Key ${apiKey}`)
            })
          },
        },
      },
    },
  }
})
