import { STATIC_HOST } from './hosting'

/**
 * Without a graphics card the stem splitter runs on the processor, and the browser only gives it
 * more than one core on an "isolated" page. On the web version a small service worker
 * (public/isolate.js) makes the page isolated; it takes one reload, right at the first visit.
 */
export async function isolate() {
  if (!STATIC_HOST || window.crossOriginIsolated || !navigator.serviceWorker) return
  if (await navigator.gpu?.requestAdapter().catch(() => null)) return // not needed
  try {
    if (sessionStorage.getItem('dreamchop.isolated')) return // tried already
    sessionStorage.setItem('dreamchop.isolated', '1')
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}isolate.js`)
    await navigator.serviceWorker.ready
    location.reload()
  } catch {
    /* the splitter then runs on one core */
  }
}
