import { PAD_COLORS, SONG_COLORS, emptyPads, useStore, type Cut, type Hit, type Id, type Pattern, type Seq, type SeqCell, type Song } from '../store'
import { DRUM_KINDS, MAX_LEN, SR, drumVoice, renderDrum, type DrumKind, type DrumVoice } from '../audio/drumSynth'
import { wavBlob } from '../audio/render'
import { uid } from './sound'
import { DRUM_PRESETS, ROLES, type DrumPreset, type Role } from './drumPresets'
import { newFx } from './fxList'
import type { SoundPatch } from './types'

/**
 * Drum kits made in the app and beats made in the step sequencer.
 *
 * A drum kit is a song whose audio is made from its drum sounds: pad i's sound sits at i × SLOT
 * seconds of that audio. So everything that works on songs (effects, takes, the playlist, export)
 * works on drums too. Change a sound and its piece of the audio is made again.
 */

export const SLOT = 3.5
const st = () => useStore.getState()
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))

// ---------- making the audio ----------

const rendered = new Map<string, Float32Array>()
function renderCached(v: DrumVoice) {
  const key = JSON.stringify(v)
  let x = rendered.get(key)
  if (!x) {
    x = renderDrum(v)
    // Never longer than a pad's space (overdrive can ask for very long sounds).
    if (x.length > MAX_LEN * SR) x = x.slice(0, Math.round(MAX_LEN * SR))
    rendered.set(key, x)
    if (rendered.size > 200) rendered.delete(rendered.keys().next().value as string)
  }
  return x
}
const voiceSeconds = (v: DrumVoice) => renderCached(v).length / SR

function kitBuffer(voices: (DrumVoice | null)[], old?: AudioBuffer, only?: Set<number>): AudioBuffer {
  // Mono, and only as long as the last pad that has a sound.
  let last = 0
  voices.forEach((v, i) => v && (last = i))
  const slot = Math.round(SLOT * SR)
  const n = slot * (last + 1)
  const b = new AudioBuffer({ length: n, numberOfChannels: 1, sampleRate: SR })
  const ch = b.getChannelData(0)
  if (old && only) ch.set(old.getChannelData(0).subarray(0, Math.min(n, old.length)))
  voices.forEach((v, i) => {
    if (i > last || (only && !only.has(i) && old && (i + 1) * slot <= old.length)) return
    const at = i * slot
    ch.fill(0, at, at + slot)
    if (v) ch.set(renderCached(v).subarray(0, Math.round(MAX_LEN * SR)), at)
  })
  return b
}

/** What each drum kit's audio was last made from (slot → voice JSON). */
const madeFrom = new Map<Id, string[]>()
let blobTimer: ReturnType<typeof setTimeout> | undefined
const blobDue = new Set<Id>()

/** Make the audio again for the slots whose sound changed (also after undo / redo). */
function syncKit(song: Song) {
  const voices = song.drums!
  const now = voices.map((v) => JSON.stringify(v))
  const before = madeFrom.get(song.id)
  const media = st().media[song.id]
  if (!before && media) {
    madeFrom.set(song.id, now) // loaded from storage: the audio already matches
    return
  }
  const changed = new Set(now.map((x, i) => (x !== before?.[i] ? i : -1)).filter((i) => i >= 0))
  if (media && !changed.size) return
  madeFrom.set(song.id, now)
  const buffer = kitBuffer(voices, media?.buffer, media ? changed : undefined)
  useStore.setState((s) => ({ media: { ...s.media, [song.id]: { blob: s.media[song.id]?.blob ?? new Blob(), buffer } } }))
  // The file to save is made a moment later, once the knobs stop moving.
  blobDue.add(song.id)
  clearTimeout(blobTimer)
  blobTimer = setTimeout(() => {
    for (const id of blobDue) {
      const m = st().media[id]
      if (m) useStore.setState((s) => ({ media: { ...s.media, [id]: { blob: wavBlob(m.buffer), buffer: m.buffer } } }))
    }
    blobDue.clear()
  }, 900)
}

/** Keep every drum kit's audio in step with its sounds. Call once at start. */
export function startDrumSync() {
  let last = st().project.songs
  for (const s of last) if (s.drums) syncKit(s)
  useStore.subscribe((s) => {
    if (s.project.songs === last) return
    last = s.project.songs
    for (const song of last) if (song.drums) syncKit(song)
  })
}

const cutFor = (slot: number, v: DrumVoice, name?: string, sound: SoundPatch = {}): Cut => ({
  start: slot * SLOT,
  end: slot * SLOT + voiceSeconds(v),
  name: name ?? DRUM_KINDS[v.kind].label,
  sound,
})

/** A part's pad sound in a style: its level and effects. */
function styleSound(preset: DrumPreset, role: Role, gain: number): SoundPatch {
  const fx = [...(preset.fx?.all ?? []), ...(preset.fx?.[role] ?? [])].map(([type, p]) => {
    const f = newFx(type)
    Object.assign(f.p, p ?? {})
    return f
  })
  const g = preset.gains?.[role] ?? gain
  return { ...(g ? { gain: g } : {}), ...(fx.length ? { fx } : {}) }
}

// ---------- kits ----------

export const isDrumKit = (song: Song | null | undefined) => !!song?.drums

/** A new drum kit with a preset's sounds. Returns its id. */
export function newDrumKit(style = 'kanyesoul', name?: string): Id {
  const preset = DRUM_PRESETS[style] ?? DRUM_PRESETS.kanyesoul
  const id = uid()
  const voices: (DrumVoice | null)[] = Array(emptyPads().length).fill(null)
  const pads = emptyPads()
  ROLES.forEach((r, i) => {
    const v = drumVoice(r.kind, { ...r.p, ...preset.kit[r.role] })
    voices[i] = v
    pads[i] = cutFor(i, v, r.label, styleSound(preset, r.role, r.gain))
  })
  st().update((p) => {
    const n = p.songs.filter((x) => x.drums).length + 1
    p.songs.push({
      id,
      name: name ?? `Drums ${n}`,
      duration: SLOT * voices.length,
      bpm: null,
      key: null,
      color: SONG_COLORS[p.songs.length % SONG_COLORS.length],
      sound: {},
      pads,
      section: { start: 0, end: SLOT * voices.length },
      sectionCuts: [],
      drums: voices,
    })
  })
  st().set({ songId: id, kitOpen: false, selectedPad: null, editing: null, picking: null, adding: false })
  return id
}

/** Change (or clear, or add) one drum sound. `key` merges a slider drag into one undo step. */
export function setDrum(songId: Id, slot: number, v: DrumVoice | null, key?: string) {
  st().update((p) => {
    const song = p.songs.find((x) => x.id === songId)
    if (!song?.drums) return
    const old = song.drums[slot]
    song.drums[slot] = v ? clone(v) : null
    if (!v) {
      song.pads[slot] = null
      return
    }
    const cut = song.pads[slot]
    const defaultName = !cut || !cut.name || (old && cut.name === DRUM_KINDS[old.kind].label)
    if (cut) {
      cut.start = slot * SLOT
      cut.end = slot * SLOT + voiceSeconds(v)
      if (defaultName) cut.name = DRUM_KINDS[v.kind].label
    } else song.pads[slot] = cutFor(slot, v)
  }, key)
}

export const drumOf = (songId: Id | null, slot: number | null) => {
  if (!songId || slot === null) return null
  return st().project.songs.find((x) => x.id === songId)?.drums?.[slot] ?? null
}

// ---------- beats ----------

const hash = (a: number, b: number, c: number) => {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** The hits a beat plays (made from its steps, swing and humanize). */
export function seqHits(seq: Seq): Hit[] {
  const step = 1 / seq.res
  const out: Hit[] = []
  seq.rows.forEach((row, ri) => {
    row.steps.forEach((c, si) => {
      if (!c) return
      let beat = si * step
      // Swing: every second step later (by up to half a step).
      if (seq.res % 2 === 0 && si % 2 === 1) beat += seq.swing * step * 0.5
      const r = Math.max(1, c.r ?? 1)
      for (let k = 0; k < r; k++) {
        const jitter = seq.human ? (hash(ri, si, k) - 0.5) * seq.human * 0.04 : 0
        const vj = seq.human ? (hash(si, ri, k + 7) - 0.5) * seq.human * 0.25 : 0
        const v = Math.max(0.05, Math.min(1, c.v * (1 - (k / r) * 0.15) + vj))
        const gain = Math.round(20 * Math.log10(v) * 10) / 10
        out.push({
          id: `s${row.pad}-${si}-${k}`,
          pad: row.pad,
          beat: Math.max(0, beat + (k * step) / r + (si === 0 && k === 0 ? Math.max(0, jitter) : jitter)),
          gain: gain || undefined,
          pitch: c.n || undefined,
          length: r > 1 ? step / r : undefined,
        })
      }
    })
  })
  return out.sort((a, b) => a.beat - b.beat)
}

/** Steps from a preset's text: . off, o soft, x normal, X loud, 2/3/4 a roll. */
function parseSteps(txt: string, n: number): (SeqCell | null)[] {
  const out: (SeqCell | null)[] = []
  const s = txt.replace(/\s/g, '')
  for (let i = 0; i < n; i++) {
    const ch = s[i % s.length] ?? '.'
    if (ch === 'X') out.push({ v: 1 })
    else if (ch === 'x') out.push({ v: 0.75 })
    else if (ch === 'o') out.push({ v: 0.4 })
    else if ('234'.includes(ch)) out.push({ v: 0.6, r: Number(ch) })
    else out.push(null)
  }
  return out
}

/** Which role a made-here drum sound plays. */
const roleOfKind = (v: DrumVoice): Role => (v.kind === 'hat' ? ((v.p.open ?? 0) > 0.3 ? 'openhat' : 'hat') : v.kind)

/** Which role a pad is, from its name (for using styles on kits that weren't made here). */
export function roleOfName(name: string | undefined): Role | null {
  const n = (name ?? '').toLowerCase()
  if (/open/.test(n) && /hat|hh/.test(n)) return 'openhat'
  if (/808|sub|bass/.test(n)) return '808'
  if (/kick|bd|bass ?drum/.test(n)) return 'kick'
  if (/snare|sd/.test(n)) return 'snare'
  if (/clap/.test(n)) return 'clap'
  if (/hat|hh/.test(n)) return 'hat'
  if (/tom/.test(n)) return 'tom'
  if (/rim/.test(n)) return 'rim'
  if (/crash|cymbal/.test(n)) return 'crash'
  if (/perc|bell|conga|shaker/.test(n)) return 'perc'
  return null
}

export function bankRoles(bank: Id): Map<Role, number> {
  const s = st()
  const song = s.project.songs.find((x) => x.id === bank)
  const out = new Map<Role, number>()
  const pads = song ? song.pads : s.project.kit.pads.map((kp) => (kp?.cut ?? null) || (kp ? s.project.songs.find((x) => x.id === kp.songId)?.pads[kp.pad] ?? null : null))
  pads.forEach((c, i) => {
    if (!c) return
    const v = song?.drums?.[i]
    const r = v ? roleOfKind(v) : roleOfName(c.name)
    if (r && !out.has(r)) out.set(r, i)
  })
  return out
}

/** The pads a beat shows as rows: every pad that has a sound. */
export function bankRows(bank: Id): number[] {
  const s = st()
  const song = s.project.songs.find((x) => x.id === bank)
  const pads = song ? song.pads : s.project.kit.pads
  return pads.map((c, i) => (c ? i : -1)).filter((i) => i >= 0)
}

function emptySeq(bank: Id, bars = 1, res = 4): Seq {
  return { res, bars, swing: 0, human: 0, rows: bankRows(bank).map((pad) => ({ pad, steps: Array(bars * 4 * res).fill(null) })) }
}

/** Write a beat's steps and make its hits (one undo step per `key`). */
export function setSeq(id: Id, recipe: (seq: Seq, p: Pattern) => void, key?: string) {
  st().update((p) => {
    const pat = p.patterns.find((x) => x.id === id)
    if (!pat?.seq) return
    recipe(pat.seq, pat)
    const n = pat.seq.bars * 4 * pat.seq.res
    for (const r of pat.seq.rows) {
      if (r.steps.length < n) r.steps.push(...Array(n - r.steps.length).fill(null))
      else if (r.steps.length > n) r.steps.length = n
    }
    pat.length = pat.seq.bars * 4
    pat.hits = seqHits(pat.seq)
  }, key)
}

/** A new beat on a bank (empty, or in a style). */
export function newBeat(bank: Id, style?: string): Id {
  const id = uid()
  st().update((p) => {
    const n = p.patterns.filter((x) => x.seq).length + 1
    p.patterns.push({ id, name: `Beat ${n}`, color: PAD_COLORS[(n + 3) % PAD_COLORS.length], bank, length: 4, hits: [], seq: emptySeq(bank) })
  })
  if (style) applyStyle(id, style, false)
  st().set({ patternId: id, takeEditor: true })
  return id
}

/**
 * Use a style on a beat: its steps (and on a drum kit made here, also its sounds).
 * sounds = false keeps the kit's sounds as they are.
 */
export function applyStyle(id: Id, style: string, sounds = true) {
  const preset = DRUM_PRESETS[style]
  const pat = st().project.patterns.find((x) => x.id === id)
  if (!preset || !pat?.seq) return
  const bank = pat.bank
  const song = st().project.songs.find((x) => x.id === bank)
  if (sounds && song?.drums) {
    ROLES.forEach((r, i) => {
      const v = drumVoice(r.kind, { ...r.p, ...preset.kit[r.role] })
      setDrum(bank, i, v, `style-${id}`)
      st().update((p) => {
        const c = p.songs.find((x) => x.id === bank)?.pads[i]
        if (!c) return
        const snd = styleSound(preset, r.role, r.gain)
        delete c.sound.gain
        delete c.sound.fx
        Object.assign(c.sound, snd)
      }, `style-${id}`)
    })
  }
  const roles = sounds && song?.drums ? new Map(ROLES.map((r, i) => [r.role, i] as const)) : bankRoles(bank)
  const res = preset.res ?? 4
  const bars = preset.bars ?? 1
  setSeq(
    id,
    (seq) => {
      seq.res = res
      seq.bars = bars
      seq.swing = preset.swing ?? 0
      seq.human = preset.human ?? 0
      seq.style = style
      const rows = bankRows(bank)
      seq.rows = rows.map((pad) => ({ pad, steps: Array(bars * 4 * res).fill(null) }))
      for (const [role, txt] of Object.entries(preset.steps)) {
        const pad = roles.get(role as Role)
        const row = seq.rows.find((r) => r.pad === pad)
        if (row) row.steps = parseSteps(txt, bars * 4 * res)
        if (row && role === '808' && preset.notes) withNotes(row.steps, preset.notes)
      }
    },
    `style-${id}`,
  )
}

/** Gives the steps that are on these notes, in turn. */
function withNotes(steps: (SeqCell | null)[], notes: number[]) {
  let k = 0
  for (const c of steps) if (c) c.n = notes[k++ % notes.length] || undefined
}

/** Ready-made 808 lines. Notes are semitones from the 808's own note (its key). */
export const BASS_LINES: Record<string, { name: string; tip: string }> = {
  kick: { name: 'Follow the kick', tip: 'An 808 on every kick, on the key note' },
  bounce: { name: 'Bounce', tip: 'Follows the kick and jumps an octave now and then' },
  walk: { name: 'Walk', tip: 'Follows the kick and moves through the scale' },
  long: { name: 'Long notes', tip: 'One long 808 at the start of each bar, changing note every bar' },
  drill: { name: 'Drill slides', tip: 'Gaps and off-beat notes that slide down' },
}

/** Fills the 808 row from the kick row in one of the BASS_LINES ways. */
export function bassLine(id: Id, mode: string) {
  const pat = st().project.patterns.find((x) => x.id === id)
  if (!pat?.seq) return
  const roles = bankRoles(pat.bank)
  const bassPad = roles.get('808')
  const kickPad = roles.get('kick')
  if (bassPad === undefined) return
  setSeq(
    id,
    (seq) => {
      const row = seq.rows.find((r) => r.pad === bassPad)
      if (!row) return
      const kick = seq.rows.find((r) => r.pad === kickPad)?.steps ?? []
      const n = row.steps.length
      const bar = seq.res * 4
      const minor = [0, 0, 3, 5, 7, 10, -2, -5]
      row.steps = Array(n).fill(null)
      for (let i = 0; i < n; i++) {
        const k = kick[i]
        const b = Math.floor(i / bar)
        if (mode === 'long') {
          if (i % bar === 0) row.steps[i] = { v: 1, n: [0, -2, -4, -5][b % 4] || undefined }
          continue
        }
        if (mode === 'drill') {
          const pos = i % bar
          const hitIt = pos === 0 || pos === Math.round(bar * 0.375) || pos === Math.round(bar * 0.6875) || (b % 2 === 1 && pos === Math.round(bar * 0.875))
          if (hitIt) row.steps[i] = { v: 0.9, n: [0, 0, -2, 3][(i + b) % 4] || undefined }
          continue
        }
        if (!k) continue
        let note = 0
        if (mode === 'bounce') note = hash(b, i, 3) > 0.7 ? 12 : 0
        if (mode === 'walk') note = i % bar === 0 ? 0 : minor[Math.floor(hash(b, i, 5) * minor.length)]
        row.steps[i] = { v: Math.max(0.6, k.v), n: note || undefined }
      }
    },
    `bass-${id}`,
  )
}

/** A variation: a few ghost notes, a moved kick, a roll. */
export function vary(id: Id) {
  const pat = st().project.patterns.find((x) => x.id === id)
  if (!pat?.seq) return
  const roles = new Map([...bankRoles(pat.bank)].map(([r, pad]) => [pad, r] as const))
  setSeq(id, (seq) => {
    for (const row of seq.rows) {
      const role = roles.get(row.pad)
      const n = row.steps.length
      const on = row.steps.map((c, i) => (c ? i : -1)).filter((i) => i >= 0)
      if (!on.length) continue
      if (role === 'hat') {
        for (let k = 0; k < 2; k++) {
          const i = Math.floor(Math.random() * n)
          row.steps[i] = row.steps[i] ? (Math.random() < 0.5 ? null : { v: 0.6, r: [2, 3, 4][Math.floor(Math.random() * 3)] }) : { v: 0.35 }
        }
      } else if (role === 'kick' || role === '808') {
        const from = on[Math.floor(Math.random() * on.length)]
        if (from === 0) continue
        const to = Math.max(1, Math.min(n - 1, from + (Math.random() < 0.5 ? -1 : 1)))
        if (!row.steps[to]) {
          row.steps[to] = row.steps[from]
          row.steps[from] = null
        }
      } else if (role === 'snare' || role === 'clap' || role === 'rim') {
        const i = Math.floor(Math.random() * n)
        if (!row.steps[i]) row.steps[i] = { v: 0.3 }
        else if (row.steps[i]!.v < 0.5) row.steps[i] = null
      }
    }
  })
}

// ---------- a kit from a song's own drums ----------

/**
 * Finds the song's drum hits (its drum stem if it has one), sorts them into kick, snare, hats and
 * perc by how they sound, and makes a new song (same audio) whose pads are the best one of each.
 */
export async function kitFromSong(songId: Id): Promise<Id | null> {
  const s = st()
  const song = s.project.songs.find((x) => x.id === songId)
  if (!song) return null
  const stem = s.project.songs.find((x) => x.stemOf === songId && x.stem === 'drums')
  const src = stem ?? song
  const media = s.media[src.id]
  if (!media) return null
  const { onsetCurve, peaks, refine, mono } = await import('../audio/onsets')
  const buf = media.buffer
  const x = mono(buf)
  const sr = buf.sampleRate
  const all = peaks(onsetCurve(buf, 0, buf.duration))
    .sort((a, b) => b.s - a.s)
    .slice(0, 400)
    .map((p) => refine(buf, p.t))
    .sort((a, b) => a - b)
    .filter((t, i, arr) => i === 0 || t - arr[i - 1] > 0.06)
  const { getFft } = await import('../audio/onsets')
  const N = 2048
  const fft = getFft(N)
  const re = new Float32Array(N)
  const im = new Float32Array(N)
  type Cand = { t: number; next: number; low: number; mid: number; high: number; loud: number; ring: number }
  const cands: Cand[] = []
  const { fftInPlace } = await import('../audio/onsets')
  for (let k = 0; k < all.length; k++) {
    const t = all[k]
    const a = Math.round(t * sr)
    if (a + N >= x.length) continue
    for (let i = 0; i < N; i++) re[i] = x[a + i] * fft.win[i]
    fftInPlace(fft, re, im)
    let low = 0, mid = 0, high = 0
    for (let b = 1; b < N / 2; b++) {
      const f = (b * sr) / N
      const e = re[b] * re[b] + im[b] * im[b]
      if (f < 150) low += e
      else if (f < 2500) mid += e
      else if (f > 5000) high += e
    }
    const tot = low + mid + high || 1
    const rms = (from: number, to: number) => {
      let sum = 0
      const i0 = a + Math.round(from * sr), i1 = Math.min(x.length, a + Math.round(to * sr))
      for (let i = i0; i < i1; i++) sum += x[i] * x[i]
      return Math.sqrt(sum / Math.max(1, i1 - i0))
    }
    const head = rms(0, 0.03)
    cands.push({ t, next: all[k + 1] ?? buf.duration, low: low / tot, mid: mid / tot, high: high / tot, loud: head, ring: rms(0.15, 0.3) / (head || 1) })
  }
  const pick = (score: (c: Cand) => number, used: Set<number>) => {
    let best = -1, bs = 0
    cands.forEach((c, i) => {
      if (used.has(i)) return
      const sc = score(c) * c.loud * Math.min(1, (c.next - c.t) / 0.25)
      if (sc > bs) {
        bs = sc
        best = i
      }
    })
    if (best >= 0) used.add(best)
    return best >= 0 ? cands[best] : null
  }
  const used = new Set<number>()
  const picks: { role: string; c: Cand | null; max: number }[] = [
    { role: 'Kick', c: pick((c) => (c.low > 0.45 && c.high < 0.25 ? c.low : 0), used), max: 0.6 },
    { role: 'Snare', c: pick((c) => (c.mid > 0.35 && c.low < 0.45 ? c.mid + c.high * 0.5 : 0), used), max: 0.45 },
    { role: 'Hat', c: pick((c) => (c.high > 0.45 && c.ring < 0.35 ? c.high : 0), used), max: 0.15 },
    { role: 'Open hat', c: pick((c) => (c.high > 0.4 && c.ring >= 0.35 ? c.high : 0), used), max: 0.6 },
    { role: 'Kick 2', c: pick((c) => (c.low > 0.4 ? c.low : 0), used), max: 0.6 },
    { role: 'Snare 2', c: pick((c) => (c.mid > 0.3 && c.low < 0.5 ? c.mid : 0), used), max: 0.45 },
    { role: 'Perc', c: pick((c) => c.mid * 0.5 + c.high * 0.5, used), max: 0.4 },
  ]
  const pads = emptyPads()
  let slot = 0
  for (const p of picks) {
    if (!p.c) continue
    pads[slot++] = { start: p.c.t, end: Math.min(p.c.t + p.max, p.c.next - 0.004), name: p.role, sound: {} }
  }
  if (!slot) return null
  const nid = uid()
  st().update((p) => {
    p.songs.push({
      ...clone(src),
      id: nid,
      name: `${song.name.split(' - ')[0]} kit`,
      color: SONG_COLORS[p.songs.length % SONG_COLORS.length],
      sound: {},
      pads,
      sectionCuts: [],
      stemOf: undefined,
      stem: undefined,
    })
  })
  st().set({ media: { ...st().media, [nid]: media }, songId: nid, kitOpen: false, selectedPad: null, editing: null, picking: null })
  return nid
}

export type { DrumKind }

/** Add a pad's row to a beat (if it isn't there yet). */
export function addRow(patId: Id, pad: number) {
  setSeq(patId, (seq) => {
    seq.hidden = seq.hidden?.filter((x) => x !== pad)
    if (seq.rows.some((r) => r.pad === pad)) return
    seq.rows.push({ pad, steps: Array(seq.bars * 4 * seq.res).fill(null) })
  })
}

/** Take a row out of a beat (the pad itself stays). */
export function removeRow(patId: Id, pad: number) {
  setSeq(patId, (seq) => {
    seq.rows = seq.rows.filter((r) => r.pad !== pad)
    seq.hidden = [...new Set([...(seq.hidden ?? []), pad])]
  })
}

/** A new drum sound on the first free pad of a drum kit, with its own row: as many kicks as you like. */
export function addDrumSound(patId: Id, kind: DrumKind): number | null {
  const pat = st().project.patterns.find((x) => x.id === patId)
  const song = pat && st().project.songs.find((x) => x.id === pat.bank)
  if (!song?.drums) return null
  const slot = song.pads.findIndex((c) => !c)
  if (slot < 0) return null
  const same = song.pads.filter((c) => c && DRUM_KINDS[kind].label && c.name?.startsWith(DRUM_KINDS[kind].label)).length
  setDrum(song.id, slot, drumVoice(kind, {}))
  st().update((p) => {
    const c = p.songs.find((x) => x.id === song.id)?.pads[slot]
    if (c && same) c.name = `${DRUM_KINDS[kind].label} ${same + 1}`
  })
  addRow(patId, slot)
  return slot
}

/** Beats you saved: kept in this browser, usable on any kit (rows are matched by drum part). */
export type MyBeat = { name: string; res: number; bars: number; swing: number; human: number; rows: { name: string; role: Role | null; steps: (SeqCell | null)[] }[] }
const MY_KEY = 'dreamchop.myBeats'
export function myBeats(): MyBeat[] {
  try {
    return JSON.parse(localStorage.getItem(MY_KEY) ?? '[]') as MyBeat[]
  } catch {
    return []
  }
}
export function saveMyBeat(patId: Id, name: string) {
  const pat = st().project.patterns.find((x) => x.id === patId)
  if (!pat?.seq) return
  const pads = bankPadNames(pat.bank)
  const beat: MyBeat = {
    name,
    res: pat.seq.res,
    bars: pat.seq.bars,
    swing: pat.seq.swing,
    human: pat.seq.human,
    rows: pat.seq.rows.filter((r) => r.steps.some(Boolean)).map((r) => ({ name: pads[r.pad] ?? '', role: roleOfName(pads[r.pad]), steps: clone(r.steps) })),
  }
  const all = myBeats().filter((b) => b.name !== name)
  localStorage.setItem(MY_KEY, JSON.stringify([...all, beat]))
}
export function deleteMyBeat(name: string) {
  localStorage.setItem(MY_KEY, JSON.stringify(myBeats().filter((b) => b.name !== name)))
}
export function applyMyBeat(patId: Id, name: string) {
  const b = myBeats().find((x) => x.name === name)
  const pat = st().project.patterns.find((x) => x.id === patId)
  if (!b || !pat?.seq) return
  const pads = bankPadNames(pat.bank)
  setSeq(patId, (seq) => {
    seq.res = b.res
    seq.bars = b.bars
    seq.swing = b.swing
    seq.human = b.human
    seq.style = undefined
    const n = b.bars * 4 * b.res
    for (const r of seq.rows) r.steps = Array(n).fill(null)
    const used = new Set<number>()
    for (const row of b.rows) {
      // Same name first, then the same drum part.
      const target =
        seq.rows.find((r) => !used.has(r.pad) && pads[r.pad] === row.name) ??
        seq.rows.find((r) => !used.has(r.pad) && row.role && roleOfName(pads[r.pad]) === row.role)
      if (!target) continue
      used.add(target.pad)
      target.steps = clone(row.steps).slice(0, n)
    }
  })
}
function bankPadNames(bank: Id): (string | undefined)[] {
  const s = st()
  const song = s.project.songs.find((x) => x.id === bank)
  return (song ? song.pads : s.project.kit.pads.map((k) => k?.cut ?? null)).map((c) => (c as { name?: string } | null)?.name)
}
