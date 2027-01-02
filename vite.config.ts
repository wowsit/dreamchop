import { defineConfig, loadEnv, type Plugin } from 'vite'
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
  checkKey(env.VITE_SUPABASE_KEY)
  const strip = (prefix: string) => (path: string) => path.slice(prefix.length) || '/'

  return {
    base,
    plugins: [react(), ownScriptsOnly],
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

/**
 * In the built app the browser only runs our own scripts (blob: is for the audio and stem workers).
 * Someone who is signed in keeps their session in the browser, so no foreign script may ever run here.
 */
const ownScriptsOnly: Plugin = {
  name: 'own-scripts-only',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', injectTo: 'head-prepend', attrs: { 'http-equiv': 'Content-Security-Policy', content: "script-src 'self' blob: 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'" } },
  ],
}

/** Supabase has a public key and a secret one that skips every rule. The secret one must never get into the app. */
function checkKey(key = '') {
  let role = ''
  try {
    role = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString()).role
  } catch {
    /* not the old kind of key */
  }
  if (key.startsWith('sb_secret_') || role === 'service_role') throw new Error('VITE_SUPABASE_KEY is the SECRET key. Use the public one (publishable or anon), and replace the secret key in Supabase.')
}

/** 'dreamchop' / '/dreamchop' -> '/dreamchop/' (Vite wants a leading and trailing slash). */
function withSlashes(p: string): string {
  return `/${p.replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/')
}
