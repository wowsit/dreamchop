import { KIT_ID, type Arrangement, type Clip, type Cut, type FxSlot, type Id, type Project, type Song, type SoundPatch, type SoundSettings, type TimeSig, type TrackFx } from './types'

export const DEFAULT_SOUND: SoundSettings = {
  gain: 0,
  pan: 0,
  pitch: 0,
  stretch: 1,
  repitch: true,
  formant: 0,
  reverse: false,
  fadeIn: 0,
  fadeOut: 0,
  lowCut: 0,
  highCut: 0,
  mode: 'oneshot',
  matchTempo: false,
  fx: [],
}

/**
 * lowCut/highCut value that switches off, at this level, a cut set by a level above (song → pad →
 * clip). 0 (or no value) keeps meaning "this level adds no cut": every place that stores 0 (sliders
 * at their end, reset) means that, so 0 can't also mean "off" without changing how projects sound.
 * A level below can set a cut again.
 */
export const CUT_OFF = -1

/**
 * The lowCut/highCut value to store at a level so that exactly `hz` plays (0 = no cut).
 * `above` is the cut the levels above add up to. With one there, the value is stored negative:
 * "use this instead", because plain values can only make a cut from above stronger.
 */
export const cutValue = (hz: number, above: number) => (above > 0 ? (hz > 0 ? -hz : CUT_OFF) : Math.max(0, hz))
/** What a negative value plays at its own level. */
const cutInstead = (v: number) => (v === CUT_OFF ? 0 : -v)

/** Combine levels (song → cut → clip) into the sound that actually plays. */
export function combine(...levels: (SoundPatch | undefined)[]): SoundSettings {
  const out = { ...DEFAULT_SOUND }
  for (const l of levels) {
    if (!l) continue
    if (l.gain !== undefined) out.gain += l.gain
    if (l.pan !== undefined) out.pan = Math.max(-1, Math.min(1, out.pan + l.pan))
    if (l.pitch !== undefined) out.pitch += l.pitch
    if (l.formant !== undefined) out.formant += l.formant
    if (l.stretch !== undefined) out.stretch *= l.stretch
    if (l.reverse) out.reverse = !out.reverse
    if (l.repitch !== undefined) out.repitch = l.repitch
    if (l.fadeIn !== undefined) out.fadeIn = l.fadeIn
    if (l.fadeOut !== undefined) out.fadeOut = l.fadeOut
    if (l.lowCut !== undefined && l.lowCut < 0) out.lowCut = cutInstead(l.lowCut)
    else if (l.lowCut) out.lowCut = Math.max(out.lowCut, l.lowCut)
    if (l.highCut !== undefined && l.highCut < 0) out.highCut = cutInstead(l.highCut)
    else if (l.highCut) out.highCut = out.highCut ? Math.min(out.highCut, l.highCut) : l.highCut
    if (l.mode !== undefined) out.mode = l.mode
    if (l.matchTempo !== undefined) out.matchTempo = l.matchTempo
    if (l.fx?.length) out.fx = [...out.fx, ...l.fx.filter((f) => f.on)]
  }
  return out
}

/** What a pad plays: the song whose audio it uses, the part, and its sound levels. */
type ResolvedPad = { song: Song; cut: Cut; patches: (SoundPatch | undefined)[] }

/** Find a pad's sound, also for Kit pads (songId = KIT_ID). */
export function resolvePad(project: Project, songId: Id, pad: number): ResolvedPad | null {
  if (songId === KIT_ID) {
    const kp = project.kit?.pads[pad]
    if (!kp) return null
    const song = project.songs.find((s) => s.id === kp.songId)
    if (!song) return null
    if (kp.linked) {
      const cut = song.pads[kp.pad]
      return cut ? { song, cut, patches: [song.sound, cut.sound] } : null
    }
    return kp.cut ? { song, cut: kp.cut, patches: [song.sound, kp.cut.sound] } : null
  }
  const song = project.songs.find((s) => s.id === songId)
  // A bassline is as long as its bars, at any tempo.
  const cut = song?.bass && song.pads[pad] ? { ...song.pads[pad]!, start: 0, end: beatsToSeconds(song.bass.length, project.bpm) } : song?.pads[pad]
  return song && cut ? { song, cut, patches: [song.sound, cut.sound] } : null
}

/** What a clip plays: its pad, or its own sound once the pad has another one. */
export function resolveClip(project: Project, clip: Clip): ResolvedPad | null {
  if (!clip.own) return resolvePad(project, clip.songId, clip.pad)
  const { songId, cut } = clip.own
  const song = project.songs.find((s) => s.id === songId)
  return song ? { song, cut, patches: [song.sound, cut.sound] } : null
}

/** Is this still the same part, maybe with moved edges? */
const samePart = (a: ResolvedPad, b: ResolvedPad) =>
  a.song.id === b.song.id && !!a.cut.joined === !!b.cut.joined && a.cut.start < b.cut.end && b.cut.start < a.cut.end

/**
 * Clips in the playlist keep their sound when their pad is emptied or gets another part. Small changes
 * (its edges, its settings) still reach them. Part of every change, so it is undone together with it.
 */
export function keepClips(before: Project, after: Project): Project {
  if (before.songs === after.songs && before.kit === after.kit) return after
  const own = new Map<Id, Clip['own']>()
  for (const arr of after.arrangements)
    for (const clip of arr.clips) {
      if (clip.patternId || clip.own) continue
      const was = resolvePad(before, clip.songId, clip.pad)
      if (!was || !after.songs.some((s) => s.id === was.song.id)) continue
      const now = resolvePad(after, clip.songId, clip.pad)
      if (!now || !samePart(was, now)) own.set(clip.id, { songId: was.song.id, cut: was.cut })
    }
  if (!own.size) return after
  return { ...after, arrangements: after.arrangements.map((a) => ({ ...a, clips: a.clips.map((c) => (own.has(c.id) ? { ...c, own: own.get(c.id) } : c)) })) }
}

/** The pads of a bank (a song's pads, or the Kit's), resolved. */
export function bankPads(project: Project, bank: Id): (ResolvedPad | null)[] {
  const n = bank === KIT_ID ? project.kit?.pads.length ?? 0 : project.songs.find((s) => s.id === bank)?.pads.length ?? 0
  return Array.from({ length: n }, (_, i) => resolvePad(project, bank, i))
}

export function clipSound(project: Project, arr: Arrangement, clip: Clip): SoundSettings {
  if (clip.patternId) return combine(arr.clipSounds[clip.soundRef])
  const r = resolveClip(project, clip)
  return combine(...(r?.patches ?? []), arr.clipSounds[clip.soundRef])
}

/** Total length factor of a sound, including tempo matching. */
export function lengthFactor(s: SoundSettings, songBpm: number | null, projectBpm: number): number {
  const tempo = s.matchTempo && songBpm ? songBpm / projectBpm : 1
  // Repitch (tape style): higher pitch plays faster, so it gets shorter.
  const tape = s.repitch ? Math.pow(2, -s.pitch / 12) : 1
  return s.stretch * tempo * tape
}

/** Seconds a sound lasts once played. */
export function soundSeconds(cutLength: number, s: SoundSettings, songBpm: number | null, projectBpm: number) {
  return cutLength * lengthFactor(s, songBpm, projectBpm) + fxTail(s.fx, projectBpm)
}

/** Seconds of tail effects add after the sound (reverb, echoes). */
export function fxTail(fx: FxSlot[] | undefined, bpm: number): number {
  let t = 0
  for (const f of fx ?? []) {
    if (!f.on) continue
    if (f.type === 'reverb') t += 0.6 + Math.min(2, f.p.size) * 6
    if (f.type === 'room') t += 0.1 + Math.min(2, f.p.size) * 0.4
    if (f.type === 'delay') {
      const fb = Math.min(0.92, f.p.feedback)
      const echoes = fb > 0.01 ? Math.log(0.003) / Math.log(fb) : 1
      t += Math.min(8, (f.p.time * 60) / bpm * echoes)
    }
  }
  return Math.min(10, t)
}

export const NO_FX: TrackFx = {
  eq: { low: 0, mid: 0, high: 0 },
  comp: 0,
  saturation: 0,
  distortion: 0,
  bitcrush: 0,
  vinyl: 0,
  sidechain: { from: null, amount: 0 },
}

// ---------- time: beats, bars and time signatures ----------

export const beatsPerBar = (ts: TimeSig) => (ts.num * 4) / ts.den

function sigs(arr: Pick<Arrangement, 'timeSigs'>): TimeSig[] {
  const list = [...arr.timeSigs].sort((a, b) => a.bar - b.bar)
  if (!list.length || list[0].bar !== 0) list.unshift({ bar: 0, num: 4, den: 4 })
  return list
}

/** Beat position where a bar starts. */
export function barToBeat(arr: Pick<Arrangement, 'timeSigs'>, bar: number): number {
  const list = sigs(arr)
  let beat = 0
  for (let i = 0; i < list.length; i++) {
    const next = list[i + 1]?.bar ?? Infinity
    const bpb = beatsPerBar(list[i])
    if (bar <= next) return beat + (bar - list[i].bar) * bpb
    beat += (next - list[i].bar) * bpb
  }
  return beat
}

/** Which bar a beat falls in (fractional), and the time signature there. */
export function beatToBar(arr: Pick<Arrangement, 'timeSigs'>, beat: number): { bar: number; sig: TimeSig } {
  const list = sigs(arr)
  let at = 0
  for (let i = 0; i < list.length; i++) {
    const nextBar = list[i + 1]?.bar ?? Infinity
    const bpb = beatsPerBar(list[i])
    const span = (nextBar - list[i].bar) * bpb
    if (beat < at + span) return { bar: list[i].bar + (beat - at) / bpb, sig: list[i] }
    at += span
  }
  const last = list[list.length - 1]
  return { bar: last.bar, sig: last }
}

/** Snap a beat to the grid. grid = beats per step, or 0 for whole bars. */
export function snapBeat(arr: Pick<Arrangement, 'timeSigs'>, beat: number, grid: number): number {
  if (grid === 0) {
    const { bar } = beatToBar(arr, beat)
    return barToBeat(arr, Math.round(bar))
  }
  return Math.round(beat / grid) * grid
}

/** Where a sound was only cut and goes on right after, both sides overlap this long (seconds) and fade into each other: nothing is heard. */
export const SEAM = 0.006
export const beatsToSeconds = (beats: number, bpm: number) => (beats * 60) / bpm
export const secondsToBeats = (sec: number, bpm: number) => (sec * bpm) / 60

/** Short unique ids. */
export const uid = () => Math.random().toString(36).slice(2, 10)
