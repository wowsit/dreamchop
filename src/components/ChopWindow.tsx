import { sourceAudio } from '../audio/joined'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as Tone from 'tone'
import { DREAM_CANVAS, PAD_COLORS, PAD_STRIPS, currentArrangement, useArrangement, useStore, type ChopSlice, type Id } from '../store'
import {
  canJoin,
  chopEvents,
  copyOf,
  cutPieces,
  deletePieces,
  duplicatePieces,
  joinNext,
  layout,
  moveCut,
  movePieces,
  pastePieces,
  resetChop,
  setSlices,
  slicePieces,
  sourceOf,
  startChop,
  totalOf,
  trimPiece,
  type Copied,
  type Laid,
} from '../project/chop'
import { beatsToSeconds, resolvePad, secondsToBeats, uid } from '../project/sound'
import { allHits, detectHits, mono, nearZero } from '../audio/onsets'
import { renderSound } from '../audio/renderSound'
import { getMaster, wake } from '../audio/engine'
import { stopPlaylist } from '../audio/transport'
import { clipLabel } from './Playlist'
import { Knob } from './Knob'
import './ChopWindow.css'

/**
 * Chop a playlist clip (Dream Deck look).
 * - Sound: the clip's whole sound. Drag to pick a part, hear it, add it, or drag it into the pieces.
 * - Pieces: numbered pieces drawn like clips, placed freely on a beat grid. Drag across a piece's
 *   wave to pick a part and Cut it out; move a piece by its strip; drag the cut between two pieces.
 * Numbers never change. Only this clip changes; the pad stays as it is.
 */

type SliceMode = 'hits' | 'grid' | 'equal'
const SLICE_OPTS: Record<SliceMode, [string, number][]> = {
  hits: [
    ['Few hits', 0],
    ['Some hits', 0.5],
    ['Many hits', 1],
  ],
  grid: [
    ['1 bar', 4],
    ['1 beat', 1],
    ['1/2 beat', 0.5],
    ['1/4 beat', 0.25],
  ],
  equal: [
    ['2 parts', 2],
    ['4 parts', 4],
    ['8 parts', 8],
    ['16 parts', 16],
  ],
}
const SWATCHES = 10
const SRH = 20 // sound ruler
const SWH = 126 // sound wave
const SBH = 14 // bar under the sound (which parts the pieces use)
const SH = SRH + SWH + SBH
const RH = 22 // pieces ruler
const PH = 142 // pieces
const H = RH + PH
const TOP = RH + 2
const STRIP = 18
const PIECE_H = PH - 4
const C = DREAM_CANVAS
const FONT = 'Orbitron, "M PLUS Rounded 1c", system-ui, sans-serif'
let clipboard: Copied = []

type Zone = 'start' | 'end' | 'head' | 'body'

export function ChopWindow() {
  const clipId = useStore((s) => s.chopClip)
  if (!clipId) return null
  return <ChopEditor key={clipId} clipId={clipId} />
}

/** Loudest sample (either way) between two song times. */
function level(d: Float32Array, sr: number, t0: number, t1: number): number {
  const a = Math.min(t0, t1) * sr
  const b = Math.max(t0, t1) * sr
  if (b - a < 2) {
    const i = Math.max(0, Math.min(d.length - 2, Math.floor(a)))
    return Math.abs(d[i] + (d[i + 1] - d[i]) * (a - i))
  }
  const i0 = Math.max(0, Math.floor(a))
  const i1 = Math.min(d.length, Math.ceil(b))
  let m = 0
  for (let i = i0; i < i1; i++) {
    const v = d[i] < 0 ? -d[i] : d[i]
    if (v > m) m = v
  }
  return m
}

/** Body and strip colors of a piece: its own color, else one by its number (so neighbours differ). */
function colorsOf(s: ChopSlice) {
  let i = s.color ? PAD_COLORS.indexOf(s.color) : -1
  if (i < 0) i = ((s.n ?? 1) - 1) % SWATCHES
  return { body: PAD_COLORS[i], strip: PAD_STRIPS[i], i }
}

/** Beat label like 1, 1.2, 2.3 (bar.beat). */
const beatLabel = (k: number) => (k % 4 === 0 ? String(k / 4 + 1) : `${Math.floor(k / 4) + 1}.${(k % 4) + 1}`)
const fmtBeats = (b: number) => `${+b.toFixed(2)} ${Math.abs(b - 1) < 1e-6 ? 'beat' : 'beats'}`

function ChopEditor({ clipId }: { clipId: Id }) {
  const project = useStore((s) => s.project)
  const arr = useArrangement()
  const clip = arr.clips.find((c) => c.id === clipId)
  const rp = clip ? resolvePad(project, clip.songId, clip.pad) : null
  const media = useStore((s) => (rp ? s.media[rp.song.id] : undefined))
  const audio = media && rp ? sourceAudio(media.buffer, rp.cut) : undefined
  const canUndo = useStore((s) => s.past.length > 0)
  const lay = useMemo(() => (clip ? layout(project, arr, clip) : []), [project, arr, clip])
  const byTime = useMemo(() => [...lay].sort((a, b) => a.at - b.at), [lay])
  const src = useMemo(() => (clip ? sourceOf(project, arr, clip) : null), [project, arr, clip])
  // length factor of the plain sound (source seconds → played seconds)
  const lf0 = useMemo(() => (clip ? (layout(project, arr, clip, [{ id: 'x', from: 0, to: 1 }])[0]?.lf ?? 1) : 1), [project, arr, clip])
  const total = totalOf(lay)
  const bpm = project.bpm
  const spb = 60 / bpm
  const padColor = (clip && (clip.color ?? PAD_COLORS[clip.pad])) || PAD_COLORS[0]

  const [sel, setSel] = useState<Id[]>([])
  const [range, setRange] = useState<{ a: number; b: number } | null>(null) // on the pieces, ready to cut
  const [pick, setPick] = useState<{ a: number; b: number } | null>(null) // on the sound (source seconds)
  const [cursor, setCursor] = useState(0)
  const [loop, setLoop] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [now, setNow] = useState<number | null>(null) // number of the piece playing
  const [band, setBand] = useState<{ a: number; b: number } | null>(null)
  const [drop, setDrop] = useState<number | null>(null)
  const [mode, setMode] = useState<SliceMode>('equal')
  const [amount, setAmount] = useState<Record<SliceMode, number>>({ hits: 0.5, grid: 1, equal: 8 })
  const [hoverCur, setHoverCur] = useState('default')
  const [fit, setFit] = useState<number | null>(null)
  const [zoom, setZoom] = useState(1)
  const [width, setWidth] = useState(1000)
  const [scrollX, setScrollX] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const sndEl = useRef<HTMLDivElement>(null)
  const sndCanvas = useRef<HTMLCanvasElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const sndHead = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (fit === null && total > 0) setFit(Math.max(8, Math.ceil(secondsToBeats(total, bpm) / 4) * 4))
  }, [fit, total, bpm])
  const ppb = (width / (fit ?? 8)) * zoom
  const pps = ppb / spb
  const endBeats = secondsToBeats(total, bpm)
  const W = Math.min(5e6, Math.max(width, Math.ceil((Math.ceil(endBeats / 4) * 4 + 4) * ppb)))
  const spx = src && src.len > 0 ? width / src.len : 1 // sound lane: pixels per source second

  const close = () => {
    stopPreview()
    useStore.getState().set({ chopClip: null })
  }

  useEffect(() => {
    if (useStore.getState().playing) stopPlaylist()
    startChop(clipId)
    useStore.getState().endGesture()
  }, [clipId])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (sel.some((id) => !lay.find((x) => x.id === id))) setSel((s) => s.filter((id) => lay.find((x) => x.id === id)))
  }, [lay, sel])

  // Where sounds start in the source (source seconds): picks and cuts snap to them.
  const srcKey = src ? `${src.len}|${src.rev}|${src.cut.start}|${src.song.id}` : ''
  const hitsSrc = useMemo(() => {
    if (!audio || !src || src.len < 0.05) return [] as number[]
    try {
      const a = Math.min(src.songAt(0), src.songAt(src.len))
      return allHits(audio, a, a + src.len)
        .map((t) => (src.rev ? src.len - (t - a) : t - a))
        .sort((x, y) => x - y)
    } catch {
      return []
    }
  }, [audio, srcKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const wave = useMemo(() => (audio ? mono(audio) : null), [audio])
  const hitsOf = (p: Laid) =>
    hitsSrc.filter((h) => h > p.from + 0.005 && h < p.to - 0.005).map((h) => (p.reverse ? p.at + (p.to - h) * p.lf : p.at + (h - p.from) * p.lf))

  // pieces that touch: a cut handle sits between them
  const seams = useMemo(() => {
    const out: { l: Laid; r: Laid; t: number }[] = []
    for (const l of byTime) {
      const r = byTime.find((x) => x !== l && Math.abs(x.at - (l.at + l.dur)) < 2e-3)
      if (r) out.push({ l, r, t: r.at })
    }
    return out
  }, [byTime])

  // ---------- drawing: sound ----------
  useEffect(() => {
    const c = sndCanvas.current
    if (!c || !audio || !src || !wave) return
    const dpr = window.devicePixelRatio || 1
    const w = width
    c.width = w * dpr
    c.height = SH * dpr
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, w, SH)
    const sr = audio.sampleRate
    // ruler (beats of the sound as it plays)
    g.fillStyle = C.background
    g.beginPath()
    g.roundRect(0, 0, w, SRH + SWH, 8)
    g.fill()
    const bpx = (spb / lf0) * spx // pixels per beat
    g.font = `700 11px ${FONT}`
    for (let k = 0; k * bpx < w; k++) {
      const x = Math.round(k * bpx) + 0.5
      if (bpx < 6 && k % 4) continue
      g.fillStyle = k % 4 === 0 ? C.bar : C.beat
      g.fillRect(x - 0.5, 4, 1, SRH - 4)
      if (bpx > 34 || (k % 4 === 0 && bpx * 4 > 30)) {
        g.fillStyle = C.ink
        g.fillText(beatLabel(k), x + 4, 14)
      }
    }
    g.fillStyle = C.lane
    g.fillRect(0, SRH, w, 1)
    // wave: quiet outside the picked part
    const mid = SRH + SWH / 2
    const amp = SWH / 2 - 6
    const px0 = pick ? pick.a * spx : -1
    const px1 = pick ? pick.b * spx : -1
    if (pick) {
      g.fillStyle = padColor
      g.fillRect(px0, SRH + 1, px1 - px0, SWH - 1)
    }
    for (let x = 0; x < w; x++) {
      const v = level(wave, sr, src.songAt(x / spx), src.songAt((x + 1) / spx))
      g.fillStyle = x >= px0 && x < px1 ? C.wave : C.waveQuiet
      const h = Math.max(0.5, v * amp)
      g.fillRect(x, mid - h, 1, h * 2)
    }
    if (pick) {
      g.fillStyle = C.ink
      g.fillRect(Math.round(px0) - 1, SRH + 1, 2, SWH - 1)
      g.fillRect(Math.round(px1) - 1, SRH + 1, 2, SWH - 1)
    }
    // bar: which parts the pieces use
    const by = SRH + SWH + 5
    for (const s of byTime) {
      const { body } = colorsOf(s)
      const x0 = s.from * spx
      const x1 = s.to * spx
      g.fillStyle = body
      g.fillRect(x0, by, Math.max(2, x1 - x0), 6)
      g.strokeStyle = C.bar
      g.lineWidth = 1
      g.strokeRect(x0 + 0.5, by + 0.5, Math.max(1, x1 - x0 - 1), 5)
    }
  }, [audio, src, wave, width, spx, pick, byTime, lf0, spb, padColor])

  // ---------- drawing: pieces ----------
  useEffect(() => {
    const c = canvas.current
    if (!c || !audio || !src || !wave) return
    const dpr = window.devicePixelRatio || 1
    const vw = width
    const ox = scrollX
    c.width = vw * dpr
    c.height = H * dpr
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, -ox * dpr, 0)
    g.clearRect(ox, 0, vw, H)
    const sr = audio.sampleRate
    const vx0 = ox
    const vx1 = ox + vw

    // ruler and grid
    g.fillStyle = C.background
    g.fillRect(vx0, 0, vw, RH)
    g.fillStyle = C.lane
    g.fillRect(vx0, RH, vw, PH)
    g.font = `700 11px ${FONT}`
    const fine = ppb >= 40 ? 0.25 : ppb >= 20 ? 0.5 : 0
    for (let k = Math.max(0, Math.floor(vx0 / ppb) - 1); k <= Math.ceil(vx1 / ppb); k++) {
      const x = Math.round(k * ppb) + 0.5
      const bar = k % 4 === 0
      if (fine) {
        g.fillStyle = C.fine
        for (let q = fine; q < 1 - 1e-6; q += fine) g.fillRect(Math.round((k + q) * ppb), RH, 1, PH)
      }
      if (!bar && ppb < 8) continue
      g.fillStyle = bar ? C.bar : C.beat
      g.fillRect(x - 0.5, RH, 1, PH)
      g.fillStyle = C.bar
      g.fillRect(x - 0.5, 4, 1, RH - 4)
      if (ppb > 34 || (bar && ppb * 4 > 30)) {
        g.fillStyle = C.ink
        g.fillText(beatLabel(k), x + 4, 15)
      }
    }
    g.fillStyle = C.beat
    g.fillRect(vx0, RH - 1, vw, 1)

    for (const s of lay) {
      const x0 = s.at * pps
      const w = Math.max(3, s.dur * pps)
      if (x0 > vx1 || x0 + w < vx0) continue
      const { body, strip } = colorsOf(s)
      const on = sel.includes(s.id)
      const isNow = playing && now === s.n
      const y0 = TOP
      const h = PIECE_H
      g.save()
      g.beginPath()
      g.roundRect(x0 + 0.5, y0 + 0.5, w - 1, h - 1, 4)
      g.clip()
      g.fillStyle = body
      g.fillRect(x0, y0, w, h)
      g.fillStyle = isNow ? C.live : on ? C.ink : strip
      g.fillRect(x0, y0, w, STRIP)
      // filled, mirrored wave: source runs from→to, or to→from when reversed
      const mid = y0 + STRIP + (h - STRIP) / 2
      const amp = (h - STRIP) / 2 - 5
      const len = s.to - s.from
      g.globalAlpha = s.mute ? 0.3 : 1
      g.fillStyle = C.wave
      for (let x = Math.max(Math.floor(x0), Math.floor(vx0)); x < Math.min(x0 + w, vx1); x++) {
        const f0 = Math.max(0, (x - x0) / w)
        const f1 = Math.min(1, (x + 1 - x0) / w)
        const s0 = s.reverse ? s.to - f1 * len : s.from + f0 * len
        const s1 = s.reverse ? s.to - f0 * len : s.from + f1 * len
        const v = level(wave, sr, src.songAt(s0), src.songAt(s1))
        const hh = Math.max(0.5, v * amp)
        g.fillRect(x, mid - hh, 1, hh * 2)
      }
      g.globalAlpha = 1
      // number and signs
      if (w > 16) {
        g.font = `800 11px ${FONT}`
        g.fillStyle = on && !isNow ? C.lane : C.ink
        g.fillText(String(s.n ?? ''), x0 + 6, y0 + 13)
        const signs = [s.mute ? 'M' : '', s.reverse ? 'R' : '', s.pitch ? `${s.pitch > 0 ? '+' : ''}${s.pitch}` : ''].filter(Boolean).join(' ')
        if (signs && w > 40) {
          const tw = g.measureText(signs).width
          g.fillText(signs, x0 + w - tw - 6, y0 + 13)
        }
      }
      if (on) {
        g.strokeStyle = C.select
        g.lineWidth = 2
        g.beginPath()
        g.roundRect(x0 + 2, y0 + 2, w - 4, h - 4, 3)
        g.stroke()
      }
      g.restore()
      g.strokeStyle = C.ink
      g.lineWidth = on ? 1.5 : 1
      g.beginPath()
      g.roundRect(x0 + 0.5, y0 + 0.5, w - 1, h - 1, 4)
      g.stroke()
    }
  }, [lay, audio, src, wave, width, scrollX, ppb, pps, sel, playing, now])

  // ---------- helpers ----------
  const gridStep = (() => {
    for (const q of [0.0625, 0.125, 0.25, 0.5, 1]) if (q * ppb >= 10) return q * spb
    return spb
  })()
  function timeAt(clientX: number) {
    const r = track.current!.getBoundingClientRect()
    return Math.max(0, (clientX - r.left) / pps)
  }
  /** Other pieces' edges pull within 7 px, then the grid. */
  function snapT(t: number, free: boolean, skip: Id[] = []) {
    if (free) return Math.max(0, t)
    let best = t
    let bd = 7 / pps
    for (const x of lay) {
      if (skip.includes(x.id)) continue
      for (const e of [x.at, x.at + x.dur]) {
        if (Math.abs(e - t) < bd) {
          bd = Math.abs(e - t)
          best = e
        }
      }
    }
    if (best !== t) return best
    return Math.max(0, Math.round(t / gridStep) * gridStep)
  }
  /** Where a cut in piece p lands: its hits within 10 px, then edges and grid (Alt: free), then a zero crossing. */
  function cutAt(p: Laid, t: number, free: boolean) {
    if (!free) {
      let best: number | null = null
      let bd = 10 / pps
      for (const h of hitsOf(p)) {
        if (Math.abs(h - t) < bd) {
          bd = Math.abs(h - t)
          best = h
        }
      }
      if (best !== null) return best
      t = snapT(t, false, [p.id])
    }
    if (!audio || !src) return t
    const sAt = p.reverse ? p.to - (t - p.at) / p.lf : p.from + (t - p.at) / p.lf
    const z = nearZero(audio, src.songAt(sAt))
    const s2 = src.rev ? src.cut.end - z : z - src.cut.start
    const t2 = p.reverse ? p.at + (p.to - s2) * p.lf : p.at + (s2 - p.from) * p.lf
    return Math.abs(t2 - t) < 0.004 ? t2 : t
  }
  /** Sound lane: source time under the mouse; hits pull within 8 px (Alt: free). */
  function srcAt(clientX: number, free: boolean) {
    if (!src) return 0
    const r = sndEl.current!.getBoundingClientRect()
    const t = Math.max(0, Math.min(src.len, (clientX - r.left) / spx))
    if (free) return t
    let best = t
    let bd = 8 / spx
    for (const m of [0, src.len, ...hitsSrc]) {
      if (Math.abs(m - t) < bd) {
        bd = Math.abs(m - t)
        best = m
      }
    }
    return best
  }
  function hit(clientX: number, clientY: number): { p: Laid; zone: Zone } | null {
    const r = track.current!.getBoundingClientRect()
    const y = clientY - r.top
    if (y < TOP || y > TOP + PIECE_H) return null
    const x = clientX - r.left
    for (let i = lay.length - 1; i >= 0; i--) {
      const p = lay[i]
      const x0 = p.at * pps
      const x1 = x0 + Math.max(3, p.dur * pps)
      if (x < x0 - 3 || x > x1 + 3) continue
      const edge = Math.min(7, (x1 - x0) / 4)
      return { p, zone: x - x0 < edge ? 'start' : x1 - x < edge ? 'end' : y < TOP + STRIP ? 'head' : 'body' }
    }
    return null
  }
  function slicesNow(): ChopSlice[] {
    return currentArrangement(useStore.getState()).clips.find((x) => x.id === clipId)?.chop?.slices ?? []
  }
  function layNow() {
    const s = useStore.getState()
    const a = currentArrangement(s)
    const c = a.clips.find((x) => x.id === clipId)
    return c ? layout(s.project, a, c) : []
  }
  const selected = lay.filter((x) => sel.includes(x.id))
  const chosen = selected[0] as Laid | undefined
  const nextOf = (p: Laid | undefined) => (p ? lay.find((x) => x.id !== p.id && Math.abs(x.at - (p.at + p.dur)) < 2e-3) : undefined)

  // ---------- listening ----------
  const players = useRef<Tone.Player[]>([])
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const raf = useRef(0)
  const nowRef = useRef<number | null>(null)
  function stopPreview() {
    for (const p of players.current) {
      try {
        p.stop()
      } catch {
        /* not started */
      }
      setTimeout(() => p.dispose(), 100)
    }
    players.current = []
    timers.current.forEach(clearTimeout)
    timers.current = []
    cancelAnimationFrame(raf.current)
    if (head.current) head.current.style.display = 'none'
    if (sndHead.current) sndHead.current.style.display = 'none'
    nowRef.current = null
    setNow(null)
    setPlaying(false)
  }
  /** Play from…to (played seconds). only: just these pieces; extra: these slices instead (a picked part). */
  async function run(from: number, to: number, again: boolean, only?: Id[], extra?: ChopSlice[]) {
    stopPreview()
    const s = useStore.getState()
    const a = currentArrangement(s)
    const c0 = a.clips.find((x) => x.id === clipId)
    const m = rp && s.media[rp.song.id]
    if (!c0?.chop || !m || to - from < 0.01) return
    const slices = extra ?? (only ? c0.chop.slices.filter((x) => only.includes(x.id)) : c0.chop.slices)
    const c = { ...c0, start: 0, offset: 0, length: 1e6, chop: { ...c0.chop, slices } }
    const L = layout(s.project, a, c)
    await wake()
    const evs = chopEvents(s.project, a, c)
    const ready = await Promise.all(evs.map((e) => renderSound(m.buffer, e.cut, e.sound, e.song.bpm, s.project.bpm).catch(() => null)))
    const t0 = Tone.now() + 0.05
    const out = getMaster().input
    evs.forEach((e, i) => {
      const r = ready[i]
      if (!r) return
      const st0 = beatsToSeconds(e.startBeat, bpm)
      const en0 = st0 + beatsToSeconds(e.lengthBeats, bpm)
      const st = Math.max(st0, from)
      const en = Math.min(en0, to)
      if (en - st < 0.005) return
      const pl = new Tone.Player(r.buffer).connect(out)
      pl.playbackRate = r.rate
      pl.volume.value = e.sound.gain
      pl.fadeIn = 0.003
      pl.fadeOut = 0.004
      pl.start(t0 + (st - from), (e.offset + st - st0) * r.rate, (en - st) * r.rate)
      players.current.push(pl)
    })
    setPlaying(true)
    const tick = () => {
      const t = Math.min(to, from + (Tone.now() - t0))
      if (head.current && !extra) {
        head.current.style.display = 'block'
        head.current.style.transform = `translateX(${t * pps}px)`
      }
      const p = L.find((x) => t >= x.at && t < x.at + x.dur)
      if (sndHead.current && p) {
        const sp = p.reverse ? p.to - (t - p.at) / p.lf : p.from + (t - p.at) / p.lf
        sndHead.current.style.display = 'block'
        sndHead.current.style.transform = `translateX(${sp * spx}px)`
      }
      const n = !extra && p ? (p.n ?? null) : null
      if (n !== nowRef.current) {
        nowRef.current = n
        setNow(n)
      }
      raf.current = requestAnimationFrame(tick)
    }
    tick()
    timers.current.push(setTimeout(() => (again ? run(0, to, true) : stopPreview()), (to - from + 0.05) * 1000))
  }
  const playAll = () => {
    const end = totalOf(layNow())
    run(cursor >= end - 0.01 ? 0 : cursor, end, loop)
  }
  const audition = (p: Laid) => run(p.at, p.at + p.dur, false, [p.id])
  const hearPick = (a: number, b: number) => b - a > 0.01 && run(0, (b - a) * lf0, false, undefined, [{ id: 'pick', from: a, to: b, beat: 0 }])
  const togglePlay = () => (playing ? stopPreview() : playAll())

  useEffect(() => () => stopPreview(), []) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- mouse ----------
  function drag(onMove: (ev: PointerEvent) => void, onUp: (ev: PointerEvent, moved: boolean) => void, x0: number, y0?: number) {
    let moved = false
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 4 && (y0 === undefined || Math.abs(ev.clientY - y0) < 4)) return
      moved = true
      const sc = scroller.current
      if (sc) {
        const r = sc.getBoundingClientRect()
        if (ev.clientY > r.top && ev.clientY < r.bottom) {
          if (ev.clientX > r.right - 30) sc.scrollLeft += 14
          else if (ev.clientX < r.left + 30) sc.scrollLeft -= 14
        }
      }
      onMove(ev)
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      onUp(ev, moved)
      useStore.getState().endGesture()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  function onDown(e: React.PointerEvent) {
    if (e.button !== 0) return
    e.preventDefault()
    const r = track.current!.getBoundingClientRect()
    const t = timeAt(e.clientX)
    const x0 = e.clientX
    if (e.clientY - r.top < RH) {
      const at = (ev: { clientX: number; altKey: boolean }) => setCursor(snapT(timeAt(ev.clientX), ev.altKey))
      at(e)
      drag(at, () => playing && playAll(), x0)
      return
    }
    const h = hit(e.clientX, e.clientY)
    if (!h) {
      setRange(null)
      const keep = e.shiftKey ? sel : []
      drag(
        (ev) => {
          const a = Math.min(t, timeAt(ev.clientX))
          const b = Math.max(t, timeAt(ev.clientX))
          setBand({ a, b })
          setSel([...new Set([...keep, ...lay.filter((x) => x.at < b && x.at + x.dur > a).map((x) => x.id)])])
        },
        (_ev, moved) => {
          setBand(null)
          if (!moved) {
            setSel(keep)
            setCursor(snapT(t, e.altKey))
          }
        },
        x0,
      )
      return
    }
    const { p, zone } = h
    // the wave: drag across it to pick a part (then Cut); a click chooses the piece and plays it
    if (zone === 'body') {
      const at = (cx: number, cy: number, free: boolean) => {
        const u = hit(cx, Math.max(r.top + TOP + STRIP + 1, Math.min(r.top + TOP + PIECE_H - 2, cy)))
        return u ? cutAt(u.p, timeAt(cx), free) : snapT(timeAt(cx), free)
      }
      const a0 = at(e.clientX, e.clientY, e.altKey)
      drag(
        (ev) => {
          const b0 = at(ev.clientX, ev.clientY, ev.altKey)
          setRange({ a: Math.min(a0, b0), b: Math.max(a0, b0) })
          setSel([p.id])
        },
        (ev, moved) => {
          if (!moved) {
            setRange(null)
            setSel(e.shiftKey ? [...new Set([...sel, p.id])] : [p.id])
            setCursor(p.at)
            audition(p)
            return
          }
          const b0 = at(ev.clientX, ev.clientY, ev.altKey)
          const a = Math.min(a0, b0)
          const b = Math.max(a0, b0)
          if (b - a < 0.005) return setRange(null)
          setCursor(a)
          run(a, b, false)
        },
        x0,
      )
      return
    }
    setRange(null)
    // outer edges: trim
    if (zone !== 'head') {
      const from = slicesNow()
      const key = `chop-trim-${uid()}`
      const edge0 = zone === 'start' ? p.at : p.at + p.dur
      setSel([p.id])
      drag(
        (ev) => trimPiece(clipId, from, p.id, zone, cutAt(p, edge0 + (ev.clientX - x0) / pps, ev.altKey) - edge0, key),
        (_ev, moved) => {
          const q = layNow().find((x) => x.id === p.id)
          if (moved && q) audition(q)
        },
        x0,
      )
      return
    }
    // strip: choose, then drag to move (Ctrl: a copy); the drop line shows where it lands
    let ids = sel.includes(p.id) ? sel : e.shiftKey ? [...sel, p.id] : [p.id]
    if (e.shiftKey && sel.includes(p.id)) ids = sel.filter((x) => x !== p.id)
    setSel(ids)
    if (!ids.includes(p.id)) return
    const from = slicesNow()
    const key = `chop-move-${uid()}`
    const copy = e.ctrlKey || e.metaKey ? ids.map(() => uid()) : undefined
    drag(
      (ev) => {
        const nt = snapT(p.at + (ev.clientX - x0) / pps, ev.altKey, ids)
        setDrop(nt)
        const moved = movePieces(clipId, from, ids, secondsToBeats(nt - p.at, bpm), key, copy)
        if (copy) setSel(moved)
      },
      (_ev, moved) => {
        setDrop(null)
        if (!moved) {
          if (!e.shiftKey) setSel([p.id])
          setCursor(p.at)
          audition(p)
        }
      },
      x0,
    )
  }

  function onHover(e: React.PointerEvent) {
    if (e.buttons) return
    const r = track.current!.getBoundingClientRect()
    if (e.clientY - r.top < RH) return setHoverCur('pointer')
    const h = hit(e.clientX, e.clientY)
    setHoverCur(!h ? 'default' : h.zone === 'head' ? 'grab' : h.zone === 'body' ? 'text' : 'ew-resize')
  }

  /** Drag the cut between two touching pieces. */
  function onSeamDown(e: React.PointerEvent, l: Laid, r: Laid) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    stopPreview()
    const from = slicesNow()
    const key = `chop-cut-${uid()}`
    const x0 = e.clientX
    drag(
      (ev) => moveCut(clipId, from, l.id, r.id, cutAt(r, r.at + (ev.clientX - x0) / pps, ev.altKey) - r.at, key),
      (_ev, moved) => {
        const q = layNow().find((x) => x.id === r.id)
        if (moved && q) run(q.at, Math.min(q.at + q.dur, q.at + 1.5), false, [q.id])
      },
      x0,
    )
  }
  function onSeamKey(e: React.KeyboardEvent, l: Laid, r: Laid) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    e.stopPropagation()
    const d = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 / pps : gridStep)
    moveCut(clipId, slicesNow(), l.id, r.id, d, `chop-cutkey-${l.id}`)
  }

  // ---------- mouse: sound ----------
  function addPick(a: number, b: number, at: number) {
    if (b - a < 0.01) return
    const ids = pastePieces(clipId, [{ slice: { id: '', from: a, to: b }, rel: 0 }], at)
    setSel(ids)
    useStore.getState().endGesture()
  }
  function onSndDown(e: React.PointerEvent) {
    if (e.button !== 0 || !src) return
    e.preventDefault()
    const t = srcAt(e.clientX, e.altKey)
    const x0 = e.clientX
    const y0 = e.clientY
    if (pick && t >= pick.a && t <= pick.b && pick.b - pick.a > 0.01 && !e.shiftKey) {
      // drag the picked part down into the pieces
      let at: number | null = null
      const pk = pick
      drag(
        (ev) => {
          const sc = scroller.current?.getBoundingClientRect()
          if (!sc || ev.clientY < sc.top || ev.clientY > sc.bottom) {
            at = null
            return setDrop(null)
          }
          at = snapT(timeAt(ev.clientX), ev.altKey)
          setDrop(at)
        },
        (_ev, moved) => {
          setDrop(null)
          if (at !== null) addPick(pk.a, pk.b, at)
          else if (!moved) hearPick(pk.a, pk.b)
        },
        x0,
        y0,
      )
      return
    }
    const start = e.shiftKey && pick ? (Math.abs(t - pick.a) < Math.abs(t - pick.b) ? pick.b : pick.a) : t
    drag(
      (ev) => {
        const tt = srcAt(ev.clientX, ev.altKey)
        setPick({ a: Math.min(start, tt), b: Math.max(start, tt) })
      },
      (ev, moved) => {
        if (moved) {
          const tt = srcAt(ev.clientX, ev.altKey)
          hearPick(Math.min(start, tt), Math.max(start, tt))
        } else {
          // a click picks from here to the next hit
          const next = [...hitsSrc, src.len].find((h) => h > t + 0.02) ?? src.len
          setPick({ a: t, b: next })
          hearPick(t, next)
        }
      },
      x0,
      y0,
    )
  }

  // wheel: Ctrl zooms around the mouse, otherwise scrolls sideways
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault()
        const r = el.getBoundingClientRect()
        const mx = e.clientX - r.left
        const beat = (mx + el.scrollLeft) / ppb
        setZoom((z) => {
          const nz = Math.max(0.5, Math.min(400, z * (e.deltaY < 0 ? 1.25 : 0.8)))
          requestAnimationFrame(() => (el.scrollLeft = beat * (ppb / z) * nz - mx))
          return nz
        })
      } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault()
        el.scrollLeft += e.deltaY
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [ppb])

  // ---------- actions ----------
  /** Cut points (source seconds) for slicing [a, b] the chosen way. */
  function partsFor(a: number, b: number, m: SliceMode, amt: number): number[] {
    const cuts: number[] = []
    if (m === 'equal') for (let k = 1; k < amt; k++) cuts.push(a + ((b - a) * k) / amt)
    else if (m === 'grid') {
      const step = (amt * spb) / lf0
      for (let t = a + step; t < b - 0.02; t += step) cuts.push(t)
    } else if (audio && src) {
      const s0 = Math.min(src.songAt(a), src.songAt(b))
      const s1 = Math.max(src.songAt(a), src.songAt(b))
      for (const h of detectHits(audio, s0, s1, amt)) {
        const s = src.rev ? src.len - (h - src.cut.start) : h - src.cut.start
        if (s > a + 0.03 && s < b - 0.03) cuts.push(s)
      }
    }
    return cuts.sort((x, y) => x - y)
  }
  /** Slice the chosen pieces, or (nothing chosen) the whole sound, fresh and numbered 1, 2, 3 … */
  function slice(m: SliceMode, amt: number) {
    if (!src) return
    stopPreview()
    setRange(null)
    if (selected.length) {
      const times: number[] = []
      for (const p of selected) {
        for (const s of partsFor(p.from, p.to, m, amt)) times.push(p.reverse ? p.at + (p.to - s) * p.lf : p.at + (s - p.from) * p.lf)
      }
      cutPieces(clipId, times, sel)
    } else {
      const cuts = [0, ...partsFor(0, src.len, m, amt), src.len]
      slicePieces(
        clipId,
        cuts.slice(1).map((b, i) => ({ from: cuts[i], to: b })),
      )
    }
    useStore.getState().endGesture()
  }

  const act = {
    cut: () => {
      if (range) {
        const ids = lay.filter((x) => x.at < range.b && x.at + x.dur > range.a).map((x) => x.id)
        cutPieces(clipId, [range.a, range.b], ids)
        useStore.getState().endGesture()
        setSel(layNow().filter((x) => x.at >= range.a - 1e-4 && x.at + x.dur <= range.b + 1e-4).map((x) => x.id))
        setRange(null)
        return
      }
      // nothing picked: the chosen pieces in half (on a zero crossing)
      if (!selected.length) return
      cutPieces(
        clipId,
        selected.map((p) => cutAt(p, p.at + p.dur / 2, true)),
        sel,
      )
      useStore.getState().endGesture()
    },
    del: () => {
      if (range) {
        const ids = lay.filter((x) => x.at < range.b && x.at + x.dur > range.a).map((x) => x.id)
        cutPieces(clipId, [range.a, range.b], ids)
        deletePieces(
          clipId,
          layNow()
            .filter((x) => x.at >= range.a - 1e-4 && x.at + x.dur <= range.b + 1e-4)
            .map((x) => x.id),
        )
        setRange(null)
        return
      }
      if (sel.length) {
        deletePieces(clipId, sel)
        setSel([])
      }
    },
    dup: () => sel.length && setSel(duplicatePieces(clipId, sel)),
    copy: () => selected.length && (clipboard = copyOf(selected)),
    paste: () => clipboard.length && setSel(pastePieces(clipId, clipboard, cursor)),
    join: () => {
      if (!chosen) return
      const id = joinNext(clipId, chosen.id)
      if (id) setSel([id])
    },
    mute: () => {
      const all = selected.length > 0 && selected.every((x) => x.mute)
      setSlices(clipId, sel, () => ({ mute: !all || undefined }))
    },
    reverse: () => {
      const all = selected.length > 0 && selected.every((x) => x.reverse)
      setSlices(clipId, sel, () => ({ reverse: !all || undefined }))
    },
    pitch: (d: number) => setSlices(clipId, sel, (x) => ({ pitch: Math.max(-12, Math.min(12, (x.pitch ?? 0) + d)) || undefined })),
    color: (c: string) => setSlices(clipId, sel, () => ({ color: c })),
    all: () => setSel(lay.map((x) => x.id)),
    step: (dir: number) => {
      if (!byTime.length) return
      const i = byTime.findIndex((x) => x.id === sel[sel.length - 1])
      const next = byTime[i < 0 ? (dir > 0 ? 0 : byTime.length - 1) : Math.max(0, Math.min(byTime.length - 1, i + dir))]
      setSel([next.id])
      setCursor(next.at)
      audition(next)
    },
    nudge: (dir: number) => sel.length && movePieces(clipId, slicesNow(), sel, (dir * gridStep) / spb, `chop-nudge-${clipId}`),
    pick: (n: number) => {
      const p = lay.find((x) => x.n === n + 1)
      if (!p) return
      setSel([p.id])
      setCursor(p.at)
      audition(p)
    },
    add: () => pick && addPick(pick.a, pick.b, total),
    loop: () => setLoop((v) => !v),
  }

  // keys (they don't reach the rest of the app while the window is open)
  const actRef = useRef(act)
  actRef.current = act
  const playRef = useRef(togglePlay)
  playRef.current = togglePlay
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'SELECT') return
      const a = actRef.current
      const k = e.key.toLowerCase()
      const ctrl = e.ctrlKey || e.metaKey
      let done = true
      if (e.key === ' ') playRef.current()
      else if (e.key === 'Escape') close()
      else if (e.key === 'Delete' || e.key === 'Backspace') a.del()
      else if (e.key === 'Enter') a.add()
      else if (ctrl && k === 'd') a.dup()
      else if (ctrl && k === 'c') a.copy()
      else if (ctrl && k === 'v') a.paste()
      else if (ctrl && k === 'a') a.all()
      else if (ctrl && (k === 'z' || k === 'y')) done = false
      else if (!ctrl && e.key === 'ArrowRight') e.shiftKey ? a.nudge(1) : a.step(1)
      else if (!ctrl && e.key === 'ArrowLeft') e.shiftKey ? a.nudge(-1) : a.step(-1)
      else if (!ctrl && /^[1-9]$/.test(e.key)) a.pick(+e.key - 1)
      else if (!ctrl && k === 'l') a.loop()
      else if (!ctrl && k === 's') a.cut()
      else if (!ctrl && k === 'j') a.join()
      else if (!ctrl && k === 'm') a.mute()
      else if (!ctrl && k === 'r') a.reverse()
      else if (!ctrl && (e.key === '+' || e.key === '=')) a.pitch(1)
      else if (!ctrl && e.key === '-') a.pitch(-1)
      else done = false
      if (done) e.preventDefault()
      if (done || !ctrl) e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!clip) return null
  const has = selected.length > 0
  const pitchV = chosen?.pitch ?? 0
  const colorI = chosen ? colorsOf(chosen).i : -1
  const pickBeats = pick ? ((pick.b - pick.a) * lf0) / spb : src ? (src.len * lf0) / spb : 0
  const allMute = has && selected.every((x) => x.mute)
  const allRev = has && selected.every((x) => x.reverse)
  const joinable = !!chosen && selected.length === 1 && canJoin(chosen, nextOf(chosen))

  return (
    <div className="chop-back" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="chop-win" role="dialog" aria-label="Chop">
        <header className="chop-head">
          <button className="chop-light" onClick={close} title="Close (Esc)" aria-label="Close">
            <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
              <path d="M2 2l4 4M6 2L2 6" />
            </svg>
          </button>
          <span className="chop-swatch" style={{ background: padColor }} aria-hidden="true" />
          <h2>Chop</h2>
          <span className="chop-name">{clipLabel(project, clip)}</span>
          <span className="chop-space" />
          <span className="chop-label">Slice by</span>
          <div className="chop-seg" role="group" aria-label="Slice by">
            {(['hits', 'grid', 'equal'] as SliceMode[]).map((m) => (
              <button
                key={m}
                className={mode === m ? 'chosen' : ''}
                aria-pressed={mode === m}
                onClick={() => {
                  setMode(m)
                  slice(m, amount[m])
                }}
                title={has ? 'Slice the chosen pieces' : 'Slice the whole sound'}
              >
                {m === 'hits' ? 'Hits' : m === 'grid' ? 'Grid' : 'Equal parts'}
              </button>
            ))}
          </div>
          <select
            className="chop-select"
            value={amount[mode]}
            aria-label="How many"
            title={has ? 'Slice the chosen pieces' : 'Slice the whole sound'}
            onChange={(e) => {
              const v = Number(e.target.value)
              setAmount((a) => ({ ...a, [mode]: v }))
              slice(mode, v)
            }}
          >
            {SLICE_OPTS[mode].map(([n, v]) => (
              <option key={n} value={v}>
                {n}
              </option>
            ))}
          </select>
          <button className="chop-btn ghost" onClick={() => useStore.getState().undo()} disabled={!canUndo} title="Undo (Ctrl+Z)">
            Undo
          </button>
        </header>

        <div className="chop-body">
          <div className="chop-lanehead">
            <span>Sound</span>
            <span className="chop-space" />
            <span className="chop-lcdtext" title={pick ? 'Picked part' : 'Whole sound'}>
              {fmtBeats(pickBeats)}
            </span>
            <button className="chop-btn" disabled={!pick} onClick={() => pick && hearPick(pick.a, pick.b)} title="Hear the picked part">
              Hear part
            </button>
            <button className="chop-btn" disabled={!pick} onClick={act.add} title="Put it at the end. Or drag it into the pieces (Enter)">
              Add part
            </button>
          </div>
          <div className="chop-sound" ref={sndEl} style={{ height: SH }} onPointerDown={onSndDown}>
            <canvas ref={sndCanvas} style={{ width, height: SH }} />
            <div className="chop-head-line" ref={sndHead} style={{ top: SRH, bottom: 'auto', height: SWH }} />
          </div>

          <div className="chop-lanehead">
            <span>Pieces</span>
          </div>
          <div className="chop-scroll" ref={scroller} onScroll={(e) => setScrollX(e.currentTarget.scrollLeft)}>
            <div className="chop-track" ref={track} style={{ width: W, height: H, cursor: hoverCur }} onPointerDown={onDown} onPointerMove={onHover}>
              <canvas ref={canvas} style={{ position: 'absolute', left: scrollX, top: 0, width, height: H }} />
              {band && <div className="chop-band" style={{ left: band.a * pps, width: (band.b - band.a) * pps }} />}
              {range && <div className="chop-range" style={{ left: range.a * pps, width: Math.max(1, (range.b - range.a) * pps) }} />}
              <div className="chop-cursor" style={{ left: cursor * pps }} />
              {seams.map(({ l, r, t }) => (
                <button
                  key={`${l.id}-${r.id}`}
                  className="chop-seam"
                  style={{ left: t * pps }}
                  onPointerDown={(e) => onSeamDown(e, l, r)}
                  onKeyDown={(e) => onSeamKey(e, l, r)}
                  title="Drag: move the cut"
                  aria-label={`Cut between ${l.n} and ${r.n}`}
                />
              ))}
              {drop !== null && <div className="chop-drop" style={{ left: drop * pps }} />}
              <div className="chop-head-line" ref={head} />
            </div>
          </div>

          <div className={`chop-actions ${has || range ? '' : 'idle'}`}>
            <span className="chop-no">
              No. <b>{selected.length === 1 ? chosen?.n : selected.length > 1 ? `${selected.length}×` : '–'}</b>
            </span>
            <button className="chop-btn" disabled={!has} onClick={act.dup} title="Play it again right after (Ctrl+D)">
              <RepeatIcon />
              Repeat
            </button>
            <button className={`chop-btn ${allMute ? 'chosen' : ''}`} aria-pressed={allMute} disabled={!has} onClick={act.mute} title="Silent, but keeps its space (M)">
              <MuteIcon />
              Mute
            </button>
            <button className={`chop-btn ${allRev ? 'chosen' : ''}`} aria-pressed={allRev} disabled={!has} onClick={act.reverse} title="Plays backwards (R)">
              <ReverseIcon />
              Reverse
            </button>
            <button className="chop-btn" disabled={!joinable} onClick={act.join} title="Join with the next piece (J)">
              <JoinIcon />
              Join
            </button>
            <button className="chop-btn" disabled={!has && !range} onClick={act.cut} title={range ? 'Make the picked part its own piece (S)' : 'Cut it in half (S)'}>
              <CutIcon />
              Cut
            </button>
            <button className="chop-btn" disabled={!has && !range} onClick={act.del} title="Delete (Del)">
              <DeleteIcon />
              Delete
            </button>
            <span className="chop-knob">
              <Knob
                label="Pitch"
                value={pitchV}
                min={-12}
                max={12}
                step={1}
                def={0}
                disabled={!has}
                format={(v) => `${v > 0 ? '+' : ''}${v} st`}
                onChange={(v) => setSlices(clipId, sel, () => ({ pitch: v || undefined }), `chop-pitch-${clipId}`)}
                onCommit={() => useStore.getState().endGesture()}
                title="Pitch in semitones (− / +)"
              />
            </span>
            <span className="chop-colors" role="group" aria-label="Color">
              {PAD_COLORS.slice(0, SWATCHES).map((c, i) => (
                <button key={c} className={colorI === i ? 'on' : ''} disabled={!has} style={{ background: c }} onClick={() => act.color(c)} aria-label={`Color ${i + 1}`} title="Color" />
              ))}
            </span>
          </div>

          <footer className="chop-foot">
            <button className={`chop-play ${playing ? 'on' : ''}`} onClick={togglePlay} aria-label={playing ? 'Stop' : 'Play'} title={playing ? 'Stop (Space)' : 'Play (Space)'}>
              <svg width="26" height="26" viewBox="0 0 34 34" aria-hidden="true">
                <path d={playing ? 'M8 8h18v18H8z' : 'M10 4L29 17L10 30Z'} />
              </svg>
            </button>
            <button className={`chop-loop ${loop ? 'on' : ''}`} onClick={act.loop} aria-pressed={loop} aria-label="Loop" title="Loop (L)">
              <LoopIcon />
            </button>
            <div className="chop-lcd">
              <div className="wide">
                <small>Piece</small>
                <span className="live">{now ?? '–'}</span>
              </div>
              <div>
                <small>Pieces</small>
                <span>{lay.length}</span>
              </div>
              <div>
                <small>Length</small>
                <span>{fmtBeats(endBeats)}</span>
              </div>
            </div>
            <span className="chop-space" />
            <button className="chop-btn ghost" onClick={() => (stopPreview(), resetChop(clipId), close())} title="Throw the chop away: the clip plays like before">
              Reset
            </button>
            <button className="chop-btn main" onClick={close} title="Done (Esc)">
              Done
            </button>
          </footer>
        </div>
      </div>
    </div>
  )
}

const Icon = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
)
const RepeatIcon = () => <Icon d="M3 7a4 4 0 0 1 4-4h5M10 1l2 2-2 2M13 9a4 4 0 0 1-4 4H4M6 15l-2-2 2-2" />
const MuteIcon = () => <Icon d="M2 6v4h2.5L8 13V3L4.5 6zM11 6l4 4M15 6l-4 4" />
const ReverseIcon = () => <Icon d="M7 4L2.5 8 7 12zM13.5 4L9 8l4.5 4z" />
const JoinIcon = () => <Icon d="M2 4h4v8H2M14 4h-4v8h4M6 8h4" />
const CutIcon = () => <Icon d="M8 1v14M4 5L1.5 8 4 11M12 5l2.5 3L12 11" />
const DeleteIcon = () => <Icon d="M3 4h10M6 4V2.5h4V4M4.5 4l.6 9.5h5.8L11.5 4" />
const LoopIcon = () => <Icon d="M3 7V6a2 2 0 0 1 2-2h7l-2-2M13 9v1a2 2 0 0 1-2 2H4l2 2" />
