/**
 * Where the app runs.
 * - BASE_URL: the path the app is served from ('/' in dev, '/<repo>/' on GitHub Pages).
 * - STATIC_HOST: built for a static host (VITE_STATIC=1). There is no dev server there, so
 *   no /cobalt (song links are hidden) and no /stems (stems are split in the browser there).
 */
export const STATIC_HOST = import.meta.env.VITE_STATIC === '1'

/** A path on our own server, respecting the base path: service('cobalt/') -> '/cobalt/' or '/repo/cobalt/'. */
export function service(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`
}

/** A static host answers missing routes with an HTML page (404 or SPA fallback): that is never our service. */
export function isHtml(res: Response): boolean {
  return (res.headers.get('content-type') ?? '').includes('text/html')
}
