import { create } from 'zustand'
import { SONG_COLORS, emptyPads, songById, useStore, type Id } from '../store'
import { decode } from '../audio/load'
import { uid } from '../project/sound'
import { clone } from '../project/util'
import type { Clean } from '../stems/clean'
import { PARTS, RATE, type Part, type Stereo } from '../stems/demucs'
import type { StemJob, StemMessage, StemStep } from '../stems/stems.worker'
import { STATIC_HOST, isHtml, service } from './hosting'

/**
 * Stem separation: split a song into drums, bass, vocals and the rest, each one a new song you
 * can sample, and clean stems. It runs in this browser, on the graphics card. Without one, the
 * dev server's stem splitter (stems/docker-compose.yml) does it if it runs, else the processor.
 */

/** What is being split or cleaned right now. done: 0…1, null = no idea how far. */
type Job = { songId: Id; step: StemStep; done: number | null; started: number; stop: () => void }
export const useStemJob = create<{ job: Job | null }>(() => ({ job: null }))

const STEP: Record<StemStep, string> = { load: 'Loading the splitter', split: 'Splitting', clean: 'Cleaning' }
export const stepText = (j: Job) => `${STEP[j.step]}${j.done === null ? '…' : ` ${Math.floor(j.done * 100)}%`}`
/** "2 min left", once that can be said. */
export function timeLeft(j: Job): string {
  const secs = (Date.now() - j.started) / 1000
  if (!j.done || j.done < 0.05 || j.done >= 1 || secs < 3) return ''
  const left = (secs / j.done) * (1 - j.done)
  return left < 60 ? `${Math.max(5, Math.ceil(left / 5) * 5)} s left` : `${Math.ceil(left / 60)} min left`
}

const STOPPED = 'stopped'
const NAMES: Record<Part, string> = { drums: 'drums', bass: 'bass', vocals: 'vocals', other: 'melody & rest' }

/** Runs one job: shows how far it is, can be stopped, and says what went wrong. */
async function runJob(songId: Id, step: StemStep, work: (signal: AbortSignal, show: (step: StemStep, done: number | null) => void) => Promise<void>) {
  if (useStemJob.getState().job) return
  const abort = new AbortController()
  let shown = step
  let started = Date.now()
  const show = (next: StemStep, done: number | null) => {
    if (next !== shown) started = Date.now()
    shown = next
    if (!abort.signal.aborted) useStemJob.setState({ job: { songId, step: next, done, started, stop: () => abort.abort(new Error(STOPPED)) } })
  }
  show(step, null)
  useStore.getState().set({ error: null })
  try {
    await work(abort.signal, show)
  } catch (e) {
    if (!abort.signal.aborted) useStore.getState().fail(e instanceof Error ? e.message : String(e))
  } finally {
    useStemJob.setState({ job: null })
  }
}

type Made = { part?: Part; blob: Blob }

function inWorker(job: StemJob, signal: AbortSignal, show: (step: StemStep, done: number | null) => void): Promise<Made[]> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../stems/stems.worker.ts', import.meta.url), { type: 'module' })
    const end = (f: () => void) => {
      w.terminate()
      f()
    }
    signal.addEventListener('abort', () => end(() => reject(signal.reason)), { once: true })
    w.onerror = () => end(() => reject(new Error("The stem splitter doesn't run in this browser.")))
    w.onmessage = (e: MessageEvent<StemMessage>) => {
      const m = e.data
      if ('step' in m) show(m.step, m.done)
      else if ('error' in m) end(() => reject(new Error(m.error)))
      else end(() => resolve(m.stems))
    }
    const sound = 'song' in job ? [job.song] : job.stems
    w.postMessage(job, sound.flat().map((c) => c.buffer as ArrayBuffer))
  })
}

/** The sound as the splitter needs it: stereo at 44.1 kHz. */
async function samples(buffer: AudioBuffer): Promise<Stereo> {
  const ctx = new OfflineAudioContext(2, Math.ceil(buffer.duration * RATE), RATE)
  const src = ctx.createBufferSource()
  src.buffer = buffer
  src.connect(ctx.destination)
  src.start()
  const b = await ctx.startRendering()
  return [b.getChannelData(0), b.getChannelData(1)]
}

const hasGpu = async () => !!(await navigator.gpu?.requestAdapter().catch(() => null))

export const splitIntoStems = (songId: Id, clean: Clean) =>
  runJob(songId, 'load', async (signal, show) => {
    const st = useStore.getState()
    const media = st.media[songId]
    if (!songById(st, songId) || !media) return
    const song = await samples(media.buffer)
    const copy = (): Stereo => [song[0].slice(), song[1].slice()]
    let made: Made[] | null = null
    if (await hasGpu()) {
      made = await inWorker({ song: copy(), clean, gpu: true }, signal, show).catch((e) => {
        if (signal.aborted || !navigator.onLine) throw e
        return null // this graphics card can't do it
      })
    }
    if (!made && !STATIC_HOST) {
      const stems = await onServer(media.blob, signal, show)
      if (stems) made = (await inWorker({ stems, clean, gpu: false }, signal, show)).map((m, i) => ({ ...m, part: PARTS[i] }))
    }
    made ??= await inWorker({ song: copy(), clean, gpu: false }, signal, show)

    const buffers = await Promise.all(made.map((m) => decode(m.blob)))
    signal.throwIfAborted()
    const parent = songById(useStore.getState(), songId)
    if (!parent) return // deleted meanwhile
    const added: Record<Id, { blob: Blob; buffer: AudioBuffer }> = {}
    const ids = made.map((m, i) => {
      const id = uid()
      added[id] = { blob: m.blob, buffer: buffers[i] }
      return id
    })
    // Sound first, then the songs, all in one undo step.
    useStore.getState().set({ media: { ...useStore.getState().media, ...added } })
    useStore.getState().update((p) => {
      made.forEach((m, i) => {
        const stem = m.part!
        p.songs.push({
          id: ids[i],
          name: `${parent.name.split(' - ')[0]} (${NAMES[stem]})`,
          duration: buffers[i].duration,
          bpm: parent.bpm,
          key: parent.key,
          color: SONG_COLORS[p.songs.length % SONG_COLORS.length],
          sound: {},
          pads: emptyPads(),
          section: { ...parent.section },
          sectionCuts: [],
          stemOf: parent.id,
          stem,
        })
      })
    })
  })

/** A cleaner copy of a stem, with its pads. The stem itself stays, to compare. */
export const cleanStem = (songId: Id, clean: Clean) =>
  runJob(songId, 'clean', async (signal, show) => {
    const st = useStore.getState()
    const song = songById(st, songId)
    const media = st.media[songId]
    if (!song || !media) return
    // The other stems of the same song tell what doesn't belong in this one (one of each).
    const others = PARTS.filter((x) => x !== song.stem).flatMap((part) => {
      const o = st.project.songs.find((x) => x.stemOf === song.stemOf && x.stem === part && st.media[x.id] && Math.abs(x.duration - song.duration) < 0.05)
      return o ? [st.media[o.id].buffer] : []
    })
    const stems = await Promise.all([media.buffer, ...others].map(samples))
    const [{ blob }] = await inWorker({ stems, only: 0, clean, gpu: false }, signal, show)
    const buffer = await decode(blob)
    signal.throwIfAborted()
    if (!songById(useStore.getState(), songId)) return
    const id = uid()
    useStore.getState().set({ media: { ...useStore.getState().media, [id]: { blob, buffer } } })
    useStore.getState().update((p) => {
      const at = p.songs.findIndex((x) => x.id === songId)
      p.songs.splice(at + 1, 0, { ...clone(song), id, name: `${song.name.replace(/ clean$/, '')} clean`, duration: buffer.duration, cleaned: true })
    })
    useStore.getState().set({ songId: id, selectedPad: null })
  })

/** The stems from the dev server's splitter, or null if it isn't running. */
async function onServer(blob: Blob, signal: AbortSignal, show: (step: StemStep, done: number | null) => void): Promise<Stereo[] | null> {
  const get = async (path: string, init?: RequestInit) => {
    const res = await fetch(service(path), { ...init, signal })
    if (!res.ok || isHtml(res)) throw new Error('The stem splitter stopped. Start it with: docker compose -f stems/docker-compose.yml up -d')
    return res
  }
  const form = new FormData()
  form.append('file', blob, 'song.mp3')
  const started = await get('stems/jobs', { method: 'POST', body: form }).catch(() => null)
  signal.throwIfAborted()
  if (!started) return null
  const { id } = (await started.json()) as { id: string }
  show('split', null)
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000))
    const s = (await (await get(`stems/jobs/${id}`)).json()) as { status: string; error?: string }
    if (s.status === 'error') throw new Error(`The stem splitter failed: ${s.error ?? 'unknown error'}`)
    if (s.status === 'done') break
  }
  return Promise.all(PARTS.map(async (part) => samples(await decode(await (await get(`stems/jobs/${id}/${part}.wav`)).blob()))))
}
