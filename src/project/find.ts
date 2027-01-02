import { create } from 'zustand'
import { useStore } from '../store'
import { importSong } from '../audio/load'
import { fetchFromLink } from '../platform/downloader'
import { download, filesOf, search, type Found, type FoundFile, type Kind, type Origin, type Site } from '../platform/finder'
import { STATIC_HOST } from '../platform/hosting'
import { importDrumKit } from './sampleKit'
import { recall, remember } from './remember'

/** Looking for songs and drum packs. Kept outside the window, so closing it loses nothing. */
type Find = {
  kind: Kind
  site: Site
  text: string
  /** null = nothing searched yet. */
  found: Found[] | null
  /** The opened result and its sounds (null while they load). */
  open: Found | null
  files: FoundFile[] | null
  loading: boolean
  /** What is being added. done: 0…1, null = no idea how far. */
  job: { url: string; done: number | null; stop?: () => void } | null
}

const SITES: Site[] = STATIC_HOST ? ['archive'] : ['archive', 'youtube', 'soundcloud']
export const sites = (kind: Kind) => (kind === 'drums' ? SITES.slice(0, 1) : SITES)
/** Most sounds put into one kit. */
export const MAX_ADD = 120

const saved = recall<Site>('dreamchop.findSite', 'archive')
export const useFind = create<Find>(() => ({
  kind: 'songs',
  site: SITES.includes(saved) ? saved : 'archive',
  text: '',
  found: null,
  open: null,
  files: null,
  loading: false,
  job: null,
}))
const get = useFind.getState
const set = useFind.setState
const fail = (e: unknown) => useStore.getState().fail(e instanceof Error ? e.message : String(e))

/** Only the newest request counts; an older one is stopped. */
let request: AbortController | null = null
async function ask<T>(work: (signal: AbortSignal) => Promise<T>, then: (v: T) => void) {
  request?.abort()
  const mine = (request = new AbortController())
  set({ loading: true })
  useStore.getState().set({ error: null })
  try {
    const v = await work(mine.signal)
    if (request === mine) then(v)
  } catch (e) {
    if (request === mine) {
      set({ open: null })
      fail(e)
    }
  } finally {
    if (request === mine) set({ loading: false })
  }
}

export function find(text = get().text) {
  const { kind } = get()
  const site = sites(kind).includes(get().site) ? get().site : 'archive'
  set({ text, open: null, files: null })
  // Without words, drums show the most loaded packs.
  if (!text.trim() && kind === 'songs') {
    request?.abort()
    return set({ found: null, loading: false })
  }
  void ask((signal) => search(site, kind, text.trim(), signal), (found) => set({ found }))
}
export function chooseKind(kind: Kind) {
  if (kind === get().kind) return
  set({ kind, found: null, text: '' })
  find()
}
export function chooseSite(site: Site) {
  remember('dreamchop.findSite', site)
  set({ site, found: null })
  find()
}
export function openFound(open: Found) {
  set({ open, files: null })
  void ask((signal) => filesOf(open.id!, get().kind, signal), (files) => set({ files }))
}
export function back() {
  request?.abort()
  set({ open: null, files: null, loading: false })
}

const originOf = (f: Found): Origin => ({ url: f.url, ...(f.by ? { by: f.by } : {}), ...(f.license ? { license: f.license } : {}) })

async function adding(url: string, work: (signal: AbortSignal, show: (done: number) => void) => Promise<unknown>, canStop = true) {
  if (get().job || useStore.getState().busy) return
  const abort = new AbortController()
  const stop = canStop ? () => abort.abort() : undefined
  set({ job: { url, done: canStop ? 0 : null, stop } })
  useStore.getState().set({ error: null })
  try {
    await work(abort.signal, (done) => !abort.signal.aborted && set({ job: { url, done: Math.min(1, done), stop } }))
  } catch (e) {
    if (!abort.signal.aborted) fail(e)
  } finally {
    useStore.getState().set({ busy: null })
    set({ job: null })
  }
}

/** Add a YouTube or SoundCloud result. */
export const addLink = (f: Found) =>
  adding(f.url, async () => {
    const { blob, name } = await fetchFromLink(f.url)
    await importSong(blob, name, originOf(f))
  }, false)

/** Add one sound of an Archive result as a song. */
export const addFile = (f: FoundFile, from: Found) =>
  adding(f.url, async (signal, show) => {
    let got = 0
    const blob = await download(f.url, signal, (n) => f.size && show((got += n) / f.size))
    signal.throwIfAborted()
    await importSong(blob, from.by && !f.name.includes(' - ') ? `${from.by} - ${f.name}` : f.name, originOf(from))
  })

/** Add these sounds of an Archive result as one drum kit. */
export const addKit = (files: FoundFile[], from: Found) =>
  adding(from.url, async (signal, show) => {
    const list = files.slice(0, MAX_ADD)
    const total = list.reduce((n, f) => n + f.size, 0)
    const out: (File | null)[] = list.map(() => null)
    let got = 0
    let next = 0
    // Four at a time: quick, and polite to the Archive. One sound that fails doesn't stop the rest.
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        while (next < list.length && !signal.aborted) {
          const i = next++
          try {
            const blob = await download(list[i].url, signal, (n) => total && show((got += n) / total))
            const file = new File([blob], list[i].path.split('/').pop()!)
            Object.defineProperty(file, 'webkitRelativePath', { value: list[i].zip ? '' : list[i].path })
            out[i] = file
          } catch {
            // left out
          }
        }
      }),
    )
    signal.throwIfAborted()
    const done = out.filter((f): f is File => !!f)
    if (!done.length) throw new Error('The download stopped halfway. Try again.')
    useStore.getState().set({ busy: 'Loading drum kit…' })
    await importDrumKit(done, from.title, originOf(from))
  })
