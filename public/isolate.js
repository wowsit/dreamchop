// Lets the stem splitter use all processor cores in browsers without WebGPU. That needs two headers
// GitHub Pages doesn't send, so this service worker adds them. It stores nothing. See src/platform/isolate.ts.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  if (new URL(e.request.url).origin !== self.location.origin) return
  if (e.request.cache === 'only-if-cached' && e.request.mode !== 'same-origin') return
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.status === 0) return res
      const headers = new Headers(res.headers)
      headers.set('Cross-Origin-Opener-Policy', 'same-origin')
      headers.set('Cross-Origin-Embedder-Policy', 'credentialless')
      headers.set('Cross-Origin-Resource-Policy', 'same-origin')
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
    }),
  )
})
