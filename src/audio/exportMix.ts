import * as Tone from 'tone'
import { FADE_IN, FADE_OUT } from '../project/hits'
import { Mp3Encoder } from '@breezystack/lamejs'
import { currentArrangement, useStore } from '../store'
import { beatsToSeconds } from '../project/sound'
import { arrangementEvents } from '../project/events'
import type { Id, SoundSettings } from '../project/types'
import { renderSound, type Rendered } from './renderSound'
import { makeChainsFor } from './mixer'
import { valueAt } from './automation'
import { makeMaster } from './sounds'

/** Offline rendering of the playlist (same scheduling as transport.ts) and file encoding. */

const SAMPLE_RATE = 44100
const TAIL = 2.5

export type MixOptions = {
  /** Render only the loop range (no tail). */
  loopOnly?: boolean
  /** Render only this track, ignoring mute/solo (used for stems). */
  onlyTrack?: Id
}

type Item = { trackId: Id; start: number; offset: number; dur: number; r: Rendered; sound: SoundSettings; fadeIn?: number; fadeOut?: number }

/** Seconds of the arrangement: end of the last clip. */
function songEnd(items: Item[]) {
  return items.reduce((m, i) => Math.max(m, i.start + i.dur / i.r.rate), 0)
}

export async function renderMix(opts: MixOptions = {}): Promise<AudioBuffer> {
  const s = useStore.getState()
  const p = s.project
  const arr = currentArrangement(s)
  const soloing = arr.tracks.some((t) => t.solo)
  const live = (id: Id) => {
    const t = arr.tracks.find((x) => x.id === id)
    if (!t) return false
    if (opts.onlyTrack) return id === opts.onlyTrack
    return soloing ? t.solo && !t.mute : !t.mute
  }
  const loop = opts.loopOnly && arr.loop.on && arr.loop.end > arr.loop.start ? arr.loop : null
  const loopStart = loop ? beatsToSeconds(loop.start, p.bpm) : 0
  const loopLen = loop ? beatsToSeconds(loop.end - loop.start, p.bpm) : 0

  const jobs = arrangementEvents(p, arr)
    .filter((ev) => live(ev.trackId))
    .map(async (ev): Promise<Item | null> => {
      const media = s.media[ev.song.id]
      if (!media) return null
      const sound = ev.sound
      const r = await renderSound(media.buffer, ev.cut, sound, ev.song.bpm, p.bpm)
      const clip = ev
      // Same maths as transport.ts: offset/length are in played seconds.
      let start = beatsToSeconds(ev.startBeat, p.bpm)
      let offPlayed = ev.offset
      let durPlayed = Math.min(beatsToSeconds(ev.lengthBeats, p.bpm), r.seconds - ev.offset)
      if (loop) {
        start -= loopStart
        if (start < 0) {
          offPlayed -= start
          durPlayed += start
          start = 0
        }
        durPlayed = Math.min(durPlayed, loopLen - start)
      }
      if (durPlayed <= 0.001) return null
      return { trackId: clip.trackId, start, offset: offPlayed * r.rate, dur: durPlayed * r.rate, r, sound, fadeIn: ev.fadeIn, fadeOut: ev.fadeOut }
    })
  const items = (await Promise.all(jobs)).filter((x): x is Item => !!x)
  const length = loop ? loopLen : songEnd(items) + TAIL
  if (!items.length || length <= 0) throw new Error('Nothing to export')

  const tracks = arr.tracks.filter((t) => live(t.id))
  const out = await Tone.Offline(async () => {
    const master = makeMaster(p.master)
    const chains = makeChainsFor(
      tracks.map((t) => ({ ...t, mute: false, solo: false })),
      master.input,
    )
    // Automation: same curves as live playback, in offline time.
    const startBeat = loop ? loop.start : 0
    for (const t of tracks) {
      const chain = chains.get(t.id)
      if (!chain) continue
      for (const lane of t.automation) {
        const pts = [...lane.points].sort((a, b) => a.beat - b.beat)
        if (!pts.length) continue
        const param = chain.params[lane.param] as unknown as Tone.Param<'number'>
        param.cancelScheduledValues(0)
        param.setValueAtTime(valueAt(pts, startBeat), 0)
        for (const pt of pts) {
          if (pt.beat <= startBeat) continue
          param.linearRampToValueAtTime(pt.value, beatsToSeconds(pt.beat - startBeat, p.bpm))
        }
      }
    }
    await master.ready
    for (const it of items) {
      const chain = chains.get(it.trackId)
      if (!chain) continue
      const panner = new Tone.Panner({ pan: it.sound.pan, channelCount: 2 }).connect(chain.input)
      const player = new Tone.Player(it.r.buffer).connect(panner)
      // A tiny fade when a sound is cut off (by the next hit or the clip end): no click.
      player.fadeIn = it.fadeIn || FADE_IN
      player.fadeOut = it.fadeOut || FADE_OUT
      player.playbackRate = it.r.rate
      player.volume.value = it.sound.gain
      player.start(it.start, it.offset, it.dur)
    }
  }, length, 2, SAMPLE_RATE)
  return out.get() as AudioBuffer
}

/** One buffer per track (each alone, master effects included). Tracks without clips are skipped. */
export async function renderStems(): Promise<{ name: string; buffer: AudioBuffer }[]> {
  const arr = currentArrangement(useStore.getState())
  const out: { name: string; buffer: AudioBuffer }[] = []
  for (const t of arr.tracks) {
    if (!arr.clips.some((c) => c.trackId === t.id)) continue
    try {
      out.push({ name: t.name, buffer: await renderMix({ onlyTrack: t.id }) })
    } catch {
      /* track has no playable clips */
    }
  }
  return out
}

export function encodeMp3(buf: AudioBuffer, kbps = 320): Blob {
  const ch = Math.min(2, buf.numberOfChannels)
  const enc = new Mp3Encoder(ch, buf.sampleRate, kbps)
  const to16 = (f: Float32Array) => {
    const o = new Int16Array(f.length)
    for (let i = 0; i < f.length; i++) {
      const v = Math.max(-1, Math.min(1, f[i]))
      o[i] = v < 0 ? v * 0x8000 : v * 0x7fff
    }
    return o
  }
  const left = to16(buf.getChannelData(0))
  const right = ch === 2 ? to16(buf.getChannelData(1)) : undefined
  const parts: Uint8Array[] = []
  for (let i = 0; i < left.length; i += 1152) {
    const d = enc.encodeBuffer(left.subarray(i, i + 1152), right?.subarray(i, i + 1152))
    if (d.length) parts.push(d)
  }
  const end = enc.flush()
  if (end.length) parts.push(end)
  return new Blob(parts as BlobPart[], { type: 'audio/mpeg' })
}

/** Run an export with the "Exporting…" message shown. */
export async function withBusy(fn: () => Promise<void>): Promise<void> {
  useStore.getState().set({ busy: 'Exporting…' })
  try {
    await fn()
  } catch (e) {
    console.error(e)
  } finally {
    useStore.getState().set({ busy: null })
  }
}
