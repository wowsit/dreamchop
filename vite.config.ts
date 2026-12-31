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
  // Path the app is served from. '/' locally; on GitHub Pages (project page) '/<repo>/'.
  const base = withSlashes(env.BASE_PATH || '/')
  const strip = (prefix: string) => (path: string) => path.slice(prefix.length) || '/'

  return {
    base,
    plugins: [react()],
    // The stem splitter's worker loads its parts when needed, and finds its .wasm file by itself.
    worker: { format: 'es' },
    optimizeDeps: { exclude: ['onnxruntime-web'] },
    server: {
      port: 5173,
      proxy: {
        [`${base}stems`]: {
          target: stemsTarget,
          changeOrigin: true,
          rewrite: strip(`${base}stems`),
        },
        [`${base}cobalt`]: {
          target,
          changeOrigin: true,
          rewrite: strip(`${base}cobalt`),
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

/** 'dreamchop' / '/dreamchop' -> '/dreamchop/' (Vite wants a leading and trailing slash). */
function withSlashes(p: string): string {
  return `/${p.replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/')
}
