import * as Tone from 'tone'
import { idOf } from './renderSound'
import { FADE_IN, FADE_OUT } from '../project/hits'
import { currentArrangement, useStore, type Id } from '../store'
import { beatsToSeconds, secondsToBeats } from '../project/sound'
import { clipEvents, type PlayEvent } from '../project/events'
import type { Arrangement, Project } from '../store'
import { getMaster, wake } from './engine'
import { renderSound } from './renderSound'
import { makeTrackChain, type TrackChain } from './mixer'

/** Playlist playback on the Tone.js transport. Clips are players synced to the transport. */

const chains = new Map<Id, TrackChain>()
/** One sounding clip event on the transport. sig = everything that needs a new render if it changes. */
type Voice = { sig: string; player: Tone.Player; panner: Tone.Panner; gain: number; pan: number }
let voices = new Map<string, Voice>()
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

function dropVoice(v: Voice) {
  v.player.unsync()
  v.player.dispose()
  v.panner.dispose()
}

function clearVoices() {
  for (const v of voices.values()) dropVoice(v)
  voices.clear()
}

/** Fade a voice out quickly, then throw it away (no click when it is swapped or removed). */
function fadeVoice(v: Voice) {
  v.player.volume.rampTo(-80, 0.03)
  setTimeout(() => dropVoice(v), 120)
}

/** Every clip event with a key that stays the same while you edit (clip id + its n-th event). */
function keyedEvents(p: Project, arr: Arrangement) {
  return arr.clips.flatMap((c) => clipEvents(p, arr, c).map((ev, i) => ({ key: `${c.id}#${i}`, ev })))
}

function renderSig(ev: PlayEvent, bpm: number) {
  const { gain, pan, mode, ...rest } = ev.sound
  void gain
  void pan
  void mode
  const m = useStore.getState().media[ev.song.id]
  return JSON.stringify([ev.song.id, m ? idOf(m.buffer) : 0, ev.cut.start, ev.cut.end, rest, ev.startBeat, ev.lengthBeats, ev.offset, ev.fadeIn, ev.fadeOut, ev.trackId, bpm])
}

/** Put a rendered event on the transport. crossfade: it comes in softly (it replaces a sound that was playing). */
function makeVoice(ev: PlayEvent, r: Awaited<ReturnType<typeof renderSound>>, bpm: number, sig: string, crossfade = false): Voice | null {
  const chain = chains.get(ev.trackId)
  if (!chain) return null
  // Offset and duration are in buffer time; the clip's are in played time.
  const offset = ev.offset * r.rate
  const dur = Math.min(beatsToSeconds(ev.lengthBeats, bpm), r.seconds - ev.offset) * r.rate
  if (dur <= 0.001) return null
  const panner = new Tone.Panner({ pan: ev.sound.pan, channelCount: 2 }).connect(chain.input)
  const player = new Tone.Player(r.buffer).connect(panner)
  // A tiny fade when a sound is cut off (by the next hit or the clip end): no click.
  const fadeIn = ev.fadeIn || FADE_IN
  player.fadeIn = crossfade ? Math.max(0.03, fadeIn) : fadeIn
  player.fadeOut = ev.fadeOut || FADE_OUT
  player.playbackRate = r.rate
  player.volume.value = ev.sound.gain
  player.sync().start(beatsToSeconds(ev.startBeat, bpm), offset, dur)
  if (crossfade) setTimeout(() => !player.disposed && (player.fadeIn = fadeIn), 200)
  return { sig, player, panner, gain: ev.sound.gain, pan: ev.sound.pan }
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
  const events = silent ? [] : keyedEvents(p, arr)
  const ready = await Promise.all(events.map((x) => renderEvent(x.ev)))
  if (my !== token) return false
  clearVoices()
  ready.forEach((r, i) => {
    if (!r) return
    const { key, ev } = events[i]
    const sig = renderSig(ev, p.bpm)
    const v = makeVoice(ev, r, p.bpm, sig)
    if (v) voices.set(key, v)
  })
  cleanups.forEach((c) => c())
  cleanups = []
  for (const h of hooks) {
    const c = h({ arr, bpm: p.bpm })
    if (c) cleanups.push(c)
  }
  return true
}

function renderEvent(ev: PlayEvent) {
  const s = useStore.getState()
  const media = s.media[ev.song.id]
  if (!media) return Promise.resolve(null)
  return renderSound(media.buffer, ev.cut, ev.sound, ev.song.bpm, s.project.bpm).catch(() => null)
}

/**
 * An edit while playing: volume and pan change on the sounds that are playing; a clip whose sound
 * needs a new render keeps playing the old one until the new one is ready, then crossfades to it
 * at the current spot. Nothing else stops.
 */
let liveToken = 0
async function liveUpdate() {
  const my = ++liveToken
  const run = token
  const s = useStore.getState()
  const p = s.project
  const list = silent ? [] : keyedEvents(p, currentArrangement(s))
  const keys = new Set(list.map((x) => x.key))
  const changed: { key: string; ev: PlayEvent; sig: string }[] = []
  for (const x of list) {
    const sig = renderSig(x.ev, p.bpm)
    const v = voices.get(x.key)
    if (v && v.sig === sig) {
      if (v.gain !== x.ev.sound.gain) v.player.volume.rampTo((v.gain = x.ev.sound.gain), 0.03)
      if (v.pan !== x.ev.sound.pan) v.panner.pan.rampTo((v.pan = x.ev.sound.pan), 0.03)
    } else changed.push({ ...x, sig })
  }
  for (const [k, v] of voices) {
    if (keys.has(k)) continue
    fadeVoice(v)
    voices.delete(k)
  }
  if (!changed.length) return
  const ready = await Promise.all(changed.map((x) => renderEvent(x.ev)))
  // Superseded by a newer edit, or playback was started again meanwhile.
  if (my !== liveToken || run !== token || !useStore.getState().playing) return
  ready.forEach((r, i) => {
    const { key, ev, sig } = changed[i]
    const old = voices.get(key)
    if (old) fadeVoice(old)
    voices.delete(key)
    const v = r && makeVoice(ev, r, p.bpm, sig, !!old)
    if (v) voices.set(key, v)
  })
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
  // Playing starts where the playhead is. Before a loop (time selection) it plays into the loop and
  // then repeats it; only from past the loop's end does it jump back to the loop's start.
  const lp = currentArrangement(s).loop
  const want = fromBeat ?? s.playhead
  const from = !opts.silent && lp.on && lp.end > lp.start && want >= lp.end ? lp.start : want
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
  // Stop where it is (a take playing alone leaves the playlist's position alone).
  const here = silent || !useStore.getState().playing ? startedAt : Math.max(0, livePosition())
  Tone.getTransport().stop()
  clearInterval(countTimer)
  useStore.setState({ playing: false, recording: false, countIn: 0, playhead: here })
}

// The playhead is remembered between visits.
const PLAYHEAD_KEY = 'dreamchop.playhead'
try {
  const saved = Number(localStorage.getItem(PLAYHEAD_KEY))
  if (saved > 0) useStore.setState({ playhead: saved })
} catch {
  /* no storage */
}
useStore.subscribe((s, prev) => {
  if (s.playhead !== prev.playhead) {
    try {
      localStorage.setItem(PLAYHEAD_KEY, String(s.playhead))
    } catch {
      /* no storage */
    }
  }
})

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
let liveTimer: ReturnType<typeof setTimeout> | undefined
let liveAgain = false
const LIVE_EVERY = 120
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
  // A new tempo or new audio moves everything: start again from here. Anything else updates live.
  if (s.project.bpm !== prev.project.bpm || s.media !== prev.media) {
    clearTimeout(pending)
    pending = setTimeout(() => {
      if (useStore.getState().playing) playPlaylist(livePosition())
    }, 150)
    return
  }
  // Coalesce bursts (slider drags) to a few updates a second; volume and pan still answer at once.
  if (liveTimer) {
    liveAgain = true
    return
  }
  void liveUpdate()
  liveTimer = setTimeout(function again() {
    liveTimer = undefined
    if (!liveAgain) return
    liveAgain = false
    void liveUpdate()
    liveTimer = setTimeout(again, LIVE_EVERY)
  }, LIVE_EVERY)
})
