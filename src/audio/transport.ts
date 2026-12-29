import * as Tone from 'tone'
import { FADE_IN, FADE_OUT } from '../project/hits'
import { currentArrangement, useStore, type Id } from '../store'
import { beatsToSeconds, secondsToBeats } from '../project/sound'
import { arrangementEvents } from '../project/events'
import { getMaster, wake } from './engine'
import { renderSound } from './renderSound'
import { makeTrackChain, type TrackChain } from './mixer'

/** Playlist playback on the Tone.js transport. Clips are players synced to the transport. */

const chains = new Map<Id, TrackChain>()
let voices: { player: Tone.Player; panner: Tone.Panner }[] = []
let token = 0
/** Where playback started, so Stop goes back there. */
let startedAt = 0

export const trackChain = (id: Id) => chains.get(id)
/** The beat the last playback started from. */
export const startBeat = () => startedAt
export const allTrackChains = () => chains

/**
 * Extra things to put on the transport each time the playlist is (re)scheduled,
 * e.g. automation. Each hook gets the arrangement and tempo and returns a cleanup.
 */
type Hook = (ctx: { arr: ReturnType<typeof currentArrangement>; bpm: number }) => (() => void) | void
const hooks = new Set<Hook>()
let cleanups: (() => void)[] = []
export function onSchedule(h: Hook) {
  hooks.add(h)
  return () => {
    hooks.delete(h)
  }
}

function syncChains() {
  const arr = currentArrangement(useStore.getState())
  const ids = new Set(arr.tracks.map((t) => t.id))
  for (const [id, c] of chains) if (!ids.has(id)) (c.dispose(), chains.delete(id))
  for (const t of arr.tracks) {
    const c = chains.get(t.id)
    if (c) c.update(t)
    else chains.set(t.id, makeTrackChain(t, getMaster().input))
  }
}

function clearVoices() {
  for (const v of voices) {
    v.player.unsync()
    v.player.dispose()
    v.panner.dispose()
  }
  voices = []
}

/** Render every clip's sound and put it on the transport. */
/** While true, playback runs the transport without the playlist's clips (pattern recording with nothing to play along). */
let silent = false

async function schedule() {
  const my = ++token
  const s = useStore.getState()
  const p = s.project
  const arr = currentArrangement(s)
  syncChains()
  const events = silent ? [] : arrangementEvents(p, arr)
  const jobs = events.map(async (ev) => {
    const media = s.media[ev.song.id]
    if (!media) return null
    const r = await renderSound(media.buffer, ev.cut, ev.sound, ev.song.bpm, p.bpm)
    return { ev, sound: ev.sound, r }
  })
  const ready = await Promise.all(jobs)
  if (my !== token) return false
  clearVoices()
  for (const x of ready) {
    if (!x) continue
    const chain = chains.get(x.ev.trackId)
    if (!chain) continue
    const panner = new Tone.Panner({ pan: x.sound.pan, channelCount: 2 }).connect(chain.input)
    const player = new Tone.Player(x.r.buffer).connect(panner)
    // A tiny fade when a sound is cut off (by the next hit or the clip end): no click.
    player.fadeIn = x.ev.fadeIn || FADE_IN
    player.fadeOut = x.ev.fadeOut || FADE_OUT
    player.playbackRate = x.r.rate
    player.volume.value = x.sound.gain
    // Offset and duration are in buffer time; the clip's are in played time.
    const offset = x.ev.offset * x.r.rate
    const dur = Math.min(beatsToSeconds(x.ev.lengthBeats, p.bpm), x.r.seconds - x.ev.offset) * x.r.rate
    if (dur <= 0.001) continue
    player.sync().start(beatsToSeconds(x.ev.startBeat, p.bpm), offset, dur)
    voices.push({ player, panner })
  }
  cleanups.forEach((c) => c())
  cleanups = []
  for (const h of hooks) {
    const c = h({ arr, bpm: p.bpm })
    if (c) cleanups.push(c)
  }
  return true
}

function applyLoop() {
  const s = useStore.getState()
  const arr = currentArrangement(s)
  const t = Tone.getTransport()
  t.loop = arr.loop.on && arr.loop.end > arr.loop.start
  t.loopStart = beatsToSeconds(arr.loop.start, s.project.bpm)
  t.loopEnd = beatsToSeconds(arr.loop.end, s.project.bpm)
}

/** Called with the audio time of each count-in beat (for the metronome click). */
let countInClick: ((time: number, beat: number) => void) | null = null
export const setCountInClick = (f: typeof countInClick) => (countInClick = f)
let countTimer: ReturnType<typeof setInterval> | undefined
/** Audio time at which the transport (after any count-in) started. */
let startTime = 0
/** Set by the pattern recorder: while it returns true, edits don't restart playback. */
let keepRunning: () => boolean = () => false
export const setKeepRunning = (f: () => boolean) => (keepRunning = f)
export const transportStartTime = () => startTime

/**
 * Start the playlist. With countIn (beats), clicks that many beats first and then starts,
 * so you can come in on time.
 */
export async function playPlaylist(fromBeat?: number, opts: { countIn?: number; silent?: boolean } = {}) {
  await wake()
  silent = !!opts.silent
  const s = useStore.getState()
  const t = Tone.getTransport()
  t.stop()
  clearInterval(countTimer)
  t.bpm.value = s.project.bpm
  const from = fromBeat ?? s.playhead
  // A silent run (a take playing alone) leaves the playlist's own position alone.
  startedAt = silent ? s.playhead : from
  if (!(await schedule())) return
  applyLoop()
  const beat = 60 / s.project.bpm
  const n = Math.max(0, Math.round(opts.countIn ?? 0))
  const at = Tone.now() + 0.05
  for (let i = 0; i < n; i++) countInClick?.(at + i * beat, i)
  startTime = at + n * beat
  t.start(startTime, beatsToSeconds(from, s.project.bpm))
  useStore.setState({ playing: true, countIn: n })
  if (n) {
    // Show the beats counting down.
    countTimer = setInterval(() => {
      const left = Math.ceil((at + n * beat - Tone.now()) / beat)
      if (left <= 0 || !useStore.getState().playing) {
        clearInterval(countTimer)
        useStore.setState({ countIn: 0 })
      } else if (left !== useStore.getState().countIn) useStore.setState({ countIn: left })
    }, 30)
  }
}

export function stopPlaylist() {
  Tone.getTransport().stop()
  clearInterval(countTimer)
  useStore.setState({ playing: false, recording: false, countIn: 0, playhead: startedAt })
}

export function togglePlaylist() {
  return useStore.getState().playing ? stopPlaylist() : playPlaylist()
}

/** Move the playhead (restarts playback there if playing). */
export function seek(beat: number) {
  const b = Math.max(0, beat)
  if (useStore.getState().playing) playPlaylist(b)
  else useStore.setState({ playhead: b })
}

/** The live position in beats (reads the transport while playing). */
export function livePosition(): number {
  const s = useStore.getState()
  if (!s.playing || silent) return s.playhead
  return secondsToBeats(Tone.getTransport().seconds, s.project.bpm)
}

/**
 * The beat you were hearing at this moment: the transport runs a little ahead of the
 * speakers (look-ahead and output latency), so this looks back by that much.
 */
export function heardPosition(): number {
  const s = useStore.getState()
  if (!s.playing || silent) return s.playhead
  const t = Tone.getTransport()
  const ctx = Tone.getContext().rawContext as AudioContext
  const latency = (ctx.outputLatency || ctx.baseLatency || 0) as number
  const sec = t.getSecondsAtTime(Tone.immediate()) - latency
  let beat = secondsToBeats(sec, s.project.bpm)
  if (t.loop) {
    const ls = secondsToBeats(Number(t.loopStart), s.project.bpm)
    const le = secondsToBeats(Number(t.loopEnd), s.project.bpm)
    if (beat < ls && le > ls) beat += le - ls
  }
  return beat
}

// Keep playback in sync with edits.
let pending: ReturnType<typeof setTimeout> | undefined
useStore.subscribe((s, prev) => {
  if (s.project === prev.project && s.media === prev.media) return
  syncChains()
  if (s.project.bpm !== prev.project.bpm) Tone.getTransport().bpm.value = s.project.bpm
  if (!s.playing) return
  const a = currentArrangement(s)
  const b = currentArrangement(prev)
  const changed =
    a.clips !== b.clips || a.clipSounds !== b.clipSounds || s.project.songs !== prev.project.songs || s.project.bpm !== prev.project.bpm || a.tracks.length !== b.tracks.length
  if (a.loop !== b.loop) applyLoop()
  const patternsChanged = s.project.patterns !== prev.project.patterns || s.project.kit !== prev.project.kit
  // While a pattern records or loops, the recorder plays it: no restart.
  if ((!changed && !patternsChanged) || s.recording || keepRunning()) return
  clearTimeout(pending)
  pending = setTimeout(() => {
    if (useStore.getState().playing) playPlaylist(livePosition())
  }, 150)
})
