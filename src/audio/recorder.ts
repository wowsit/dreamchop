import * as Tone from 'tone'
import { KIT_ID, songById, useStore, type Id } from '../store'
import { combine, resolvePad, secondsToBeats, soundSeconds } from '../project/sound'
import * as pat from '../project/patterns'
import { getMaster, playHit, prepareHits, stopAllPads, wake } from './engine'
import { hitBeats } from '../project/hits'
import { rollChance } from '../project/piano'
import { playPlaylist, setCountInClick, setKeepRunning, stopPlaylist, transportStartTime } from './transport'
import { BPB } from '../project/util'

/**
 * Pattern recording at the pads. Record (optionally with a count-in), play the pads, and every
 * hit lands in the open pattern. In loop mode the pattern goes round and each pass adds a layer;
 * in free mode it is as long as you played. A take is one undo step.
 * While it runs, the pattern itself plays (so you hear earlier layers), plus whatever you chose
 * to play along with: nothing, the playlist, or a whole song or stem.
 */

let takeKey = ''
/** The pattern being recorded, and whether it loops (free = grows until stop). */
let recId: Id | null = null
let free = false
/** Pattern looping on its own (Play button of the pattern) without recording. */
let previewing = false
let alonePlay = false
/** Pads being held: their hit, and when the press was heard (beats since start). */
const held = new Map<string, { hit: Id; at: number; max: number }>()
/** Hits recorded in the current pass, so the scheduler doesn't play them a second time. */
const justAdded = new Map<Id, number>()
let timer: ReturnType<typeof setInterval> | undefined
let scheduledTo = 0
/** Where in the pattern playback started (beats; Play from here). */
let startOff = 0
let along: Tone.Player | null = null

// ---------- metronome ----------
let synth: Tone.Synth | null = null
function clickAt(time: number, accent: boolean) {
  if (!synth) {
    // Straight to the speakers, not through the master: the click is never exported.
    synth = new Tone.Synth({ oscillator: { type: 'sine' }, envelope: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.02 }, volume: -8 }).toDestination()
  }
  synth.triggerAttackRelease(accent ? 1760 : 1175, 0.03, time)
}
setCountInClick((time, i) => clickAt(time, i % BPB === 0))

const beatSec = () => 60 / useStore.getState().project.bpm
/** Beats since the pattern started, as heard through the speakers. */
function heardBeats() {
  const ctx = Tone.getContext().rawContext as AudioContext
  const latency = (ctx.outputLatency || ctx.baseLatency || 0) as number
  return (ctx.currentTime - latency - transportStartTime()) / beatSec()
}

const running = () => recId !== null && useStore.getState().playing
setKeepRunning(running)

/** Look-ahead scheduler: plays the pattern's hits (and the click) a little ahead of time. */
function tick() {
  const s = useStore.getState()
  const p = pat.patternById(recId)
  if (!p || !s.playing) return
  const bs = beatSec()
  const t0 = transportStartTime()
  const horizon = (Tone.now() + 0.12 - t0) / bs + startOff
  const from = scheduledTo
  if (horizon <= from) return
  scheduledTo = horizon
  // Metronome on every beat (only while recording).
  if (s.recording && s.options.recClick) {
    for (let b = Math.ceil(from - 1e-9); b < horizon; b++) if (b >= 0) clickAt(t0 + b * bs, b % BPB === 0)
  }
  if (free && s.recording) return // a free take has nothing to go round yet
  const len = p.length
  if (len <= 0) return
  for (let k = Math.max(0, Math.floor(from / len)); k * len < horizon; k++) {
    for (const h of p.hits) {
      const abs = k * len + h.beat
      if (abs < from || abs >= horizon || abs < 0) continue
      if (justAdded.get(h.id) === k) continue
      // Muted notes are skipped; a note with a chance is rolled once each time round.
      if (h.mute || !rollChance(h.chance)) continue
      // Plays until its own length, the end of its sound, or the next hit of the same pad.
      playHit(p.bank, h, t0 + (abs - startOff) * bs, hitBeats(s.project, p, h) * bs, !!p.piano)
    }
  }
}

function startScheduler() {
  scheduledTo = startOff
  justAdded.clear()
  clearInterval(timer)
  timer = setInterval(tick, 25)
}

function finish() {
  clearInterval(timer)
  along?.stop()
  along?.dispose()
  along = null
  held.clear()
  justAdded.clear()
  const id = recId
  if (id && takeKey && !previewing) {
    const p = pat.patternById(id)
    if (p?.hits.length) {
      // The take starts with its first note: no empty room before it.
      const first = Math.min(...p.hits.map((h) => h.beat))
      if (free) {
        // A free take is as long as you played, rounded up to whole bars.
        const end = Math.max(...p.hits.map((h) => h.beat - first + 0.01), BPB)
        pat.updatePattern(id, (x) => {
          for (const h of x.hits) h.beat -= first
          x.length = Math.ceil(end / BPB) * BPB
        }, takeKey)
      } else if (first > 1e-6) {
        // A loop goes round: turn it so the first note is at the start (the groove stays the same).
        pat.updatePattern(id, (x) => {
          for (const h of x.hits) h.beat = (h.beat - first + x.length) % x.length
          x.hits.sort((a, b) => a.beat - b.beat)
        }, takeKey)
      }
    } else if (free) pat.updatePattern(id, (x) => void (x.length = BPB), takeKey)
  }
  if (takeKey) useStore.getState().endGesture()
  // Hits of the take that are still ringing (or scheduled just ahead) stop with it.
  if (previewing) stopAllPads()
  takeKey = ''
  recId = null
  free = false
  previewing = false
}

// When playback stops (Space, Stop, or the playlist's own stop), the take is over.
useStore.subscribe((s, prev) => {
  if (prev.playing && !s.playing && recId) finish()
})

/** The bank the pads are showing: the Kit or the current song. */
function currentBank(): Id | null {
  const s = useStore.getState()
  return s.kitOpen ? KIT_ID : s.songId
}

/** The open pattern if it plays this bank, else a new one. */
function patternForBank(bank: Id): Id {
  const s = useStore.getState()
  const cur = pat.patternById(s.patternId)
  if (cur && cur.bank === bank) return cur.id
  const mine = s.project.patterns.filter((x) => x.bank === bank)
  if (mine.length) {
    s.set({ patternId: mine[mine.length - 1].id })
    return mine[mine.length - 1].id
  }
  return pat.newPattern(bank, Math.max(1, s.options.recBars || 1), BPB)
}

async function startAlong(choice: string) {
  if (choice === 'playlist') return
  if (choice === 'none') return
  const s = useStore.getState()
  const m = s.media[choice]
  if (!m) return
  await wake()
  along = new Tone.Player(m.buffer).connect(getMaster().input)
  along.start(transportStartTime())
}

// ---------- record / stop ----------
export async function toggleRecording() {
  const st = useStore.getState()
  if (st.recording) return stopPlaylist()
  const bank = currentBank()
  if (!bank) return
  if (st.playing) stopPlaylist()
  takeKey = `take-${Date.now()}`
  st.endGesture()
  free = st.options.recBars === 0
  const existing = pat.patternById(st.patternId)
  // Free mode always starts a fresh pattern; loop mode layers onto the open one.
  recId = free || !existing || existing.bank !== bank || existing.piano ? pat.newPattern(bank, Math.max(1, st.options.recBars || 1), BPB, 'Take') : existing.id
  if (free) pat.updatePattern(recId, (x) => void (x.length = 0), takeKey)
  startOff = 0
  useStore.setState({ recording: true })
  const choice = st.options.recAlong
  const alongSong = choice !== 'none' && choice !== 'playlist' && !!songById(st, choice)
  await playPlaylist(choice === 'playlist' ? st.playhead : 0, { countIn: Math.round(st.options.recCountIn * BPB), silent: choice !== 'playlist' })
  if (alongSong) await startAlong(choice)
  startScheduler()
}

/** Play the open pattern on a loop (no recording), optionally from a beat inside it. Alone = without the play-along choice. */
export async function togglePatternPlay(from = 0, alone = false, only?: Id) {
  const st = useStore.getState()
  if (st.playing) return stopPlaylist()
  const bank = only ? pat.patternById(only)?.bank : currentBank()
  if (!bank) return
  const id = only ?? patternForBank(bank)
  const p = pat.patternById(id)
  if (!p || p.length <= 0) return
  await prepareHits(bank, p.hits)
  startOff = Math.max(0, Math.min(p.length - 0.001, from))
  alonePlay = alone
  recId = id
  previewing = true
  free = false
  const choice = alone ? 'none' : st.options.recAlong
  await playPlaylist(choice === 'playlist' ? st.playhead : 0, { silent: choice !== 'playlist' })
  if (choice !== 'none' && choice !== 'playlist') await startAlong(choice)
  startScheduler()
}

export const previewAlone = () => alonePlay
export const isPreviewing = () => previewing && running()

/** Where the pattern's playhead is now, in beats inside the pattern (null when not running). */
export function patternPosition(): number | null {
  if (!running()) return null
  const p = pat.patternById(recId)
  if (!p) return null
  const b = heardBeats()
  if (b < 0) return null
  if (free && useStore.getState().recording) return b
  return p.length > 0 ? (b + startOff) % p.length : null
}
export const runningPatternId = () => (running() ? recId : null)

/** The last recorded press and the beat it was put on (counted on through every loop). */
let lastPress: { press: { hit: Id; at: number; max: number }; abs: number; take: string } | null = null

export function recordPress(bank: Id, pad: number) {
  const s = useStore.getState()
  if (!s.recording || !s.playing || !recId) return
  const p = pat.patternById(recId)
  if (!p || p.bank !== bank) return
  let raw = heardBeats()
  // Pressed during the last count-in beat: you meant the first beat.
  if (raw < 0) {
    if (raw < -1) return
    raw = 0
  }
  const g = s.options.recGrid
  const snapped = g > 0 ? Math.round(raw / g) * g : raw
  let abs = snapped + (raw - snapped) * s.options.recFeel
  abs = Math.max(0, abs)
  const len = free ? Infinity : p.length
  const k = Math.floor(abs / len) || 0
  let beat = free ? abs : abs - k * len
  if (!free && beat >= len - 1e-6) beat = 0
  const r = resolvePad(s.project, bank, pad)
  const maxBeats = r ? secondsToBeats(soundSeconds(r.cut.end - r.cut.start, combine(...r.patches), r.song.bpm, s.project.bpm), s.project.bpm) : 4
  const hid = pat.addHit(recId, pad, beat, takeKey)
  // The press itself already sounded; if it snapped forward, don't play it again this pass.
  justAdded.set(hid, beat < raw - k * len - 1e-6 ? -1 : k)
  // This press cut the sound before it, so the recording cuts it there too.
  const gap = lastPress && lastPress.take === takeKey ? Math.max(0.02, abs - lastPress.abs) : Infinity
  if (lastPress && gap < lastPress.press.max) {
    lastPress.press.max = gap
    pat.setHit(recId, lastPress.press.hit, { length: gap }, takeKey)
  }
  const press = { hit: hid, at: raw, max: maxBeats }
  lastPress = { press, abs, take: takeKey }
  held.set(`${bank}:${pad}`, press)
}

export function recordRelease(bank: Id, pad: number) {
  const h = held.get(`${bank}:${pad}`)
  held.delete(`${bank}:${pad}`)
  const s = useStore.getState()
  if (!h || !recId || !s.recording || !s.options.recHold) return
  const len = Math.min(h.max, Math.max(0.125, heardBeats() - h.at))
  pat.setHit(recId, h.hit, { length: len }, takeKey)
}

