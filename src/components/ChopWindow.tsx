import { sourceAudio } from '../audio/joined'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as Tone from 'tone'
import { DREAM_CANVAS, PAD_COLORS, PAD_STRIPS, currentArrangement, useArrangement, useStore, type ChopSlice, type Id, type Project } from '../store'
import {
  canFuse,
  chopEvents,
  copyOf,
  cutPieces,
  deletePieces,
  duplicatePieces,
  fitEach,
  fitPieces,
  joinNext,
  joinPieces,
  layout,
  meterOf,
  moveCut,
  movePieces,
  pastePieces,
  resetChop,
  setMeter,
  setPieceFx,
  setPieceLength,
  setSlices,
  sourceOf,
  startChop,
  totalOf,
  trimPiece,
  type Copied,
  type Laid,
} from '../project/chop'
import { beatsToSeconds, resolveClip, secondsToBeats, uid } from '../project/sound'
import { allHits, mono, nearZero } from '../audio/onsets'
import { renderSound } from '../audio/renderSound'
import { getMaster, wake } from '../audio/engine'
import { stopPlaylist } from '../audio/transport'
import { clipLabel } from './Playlist'
import { drag as follow } from '../ui/drag'
import { useWheelZoom, wheelPan } from '../ui/zoom'
import { PartGrips, PartMarks, dragPart } from '../ui/Part'
import { addMark, marksOf, nearest, setMarks } from '../project/marks'
import { Dialog } from '../ui/Dialog'
import type { Handlers } from '../ui/keys'
import { ValueControl } from '../ui/ValueControl'
import { Button, CloseLight, Dropdown, Swatches } from '../ui/parts'
import { Menu, MenuItem, MenuLine } from '../ui/Menu'
import { FxRack } from './FxRack'
import { Icon, PlayIcon, StopIcon } from '../ui/icons'
import { barsAndBeats, barsOrBeats, clock, semis, signed } from '../ui/format'
import { tip, type ActionId } from '../ui/actions'
import { clamp } from '../project/util'
import './ChopWindow.css'

/**
 * Chop a playlist clip (Dream Deck look).
 * - Sound: the clip's whole sound. Drag to pick a part (see ui/Part.tsx), hear it, add it, or drag it into the pieces.
 * - Pieces: numbered pieces drawn like clips, placed freely on a beat grid. Drag across a piece's
 *   wave to make that part its own piece, click the wave to cut there; choose, hear and move a piece
 *   by its strip; drag the cut between two pieces (right-click removes it).
 * Numbers never change. Only this clip changes; the pad stays as it is.
 */

const SWATCHES = 10
const COLORS = PAD_COLORS.slice(0, SWATCHES)
const SRH = 20 // sound ruler
const SWH = 96 // sound wave
const SBH = 14 // bar under the sound (which parts the pieces use)
const SH = SRH + SWH + SBH
const RH = 22 // pieces ruler
const PH = 196 // pieces
const H = RH + PH
const TOP = RH + 2
const STRIP = 24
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
  return { body: PAD_COLORS[i], strip: PAD_STRIPS[i] }
}

const METERS = ['4/4', '3/4', '2/4', '5/4', '6/8', '7/8', '12/8']
/** Lengths a piece can be stretched to (beats). */
const LENGTHS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20, 24, 32, 48, 64]
const longer = (n: number) => LENGTHS.find((x) => x > n + 1e-3)
const shorter = (n: number) => [...LENGTHS].reverse().find((x) => x < n - 1e-3)

/** Seconds between two numbers on the sound's ruler. */
const TICKS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
const seconds = (t: number) => `${t.toFixed(2)} s`

function ChopEditor({ clipId }: { clipId: Id }) {
  const project = useStore((s) => s.project)
  const arr = useArrangement()
  const clip = arr.clips.find((c) => c.id === clipId)
  const rp = clip ? resolveClip(project, clip) : null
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
  const { num, den } = clip ? meterOf(arr, clip) : { num: 4, den: 4 }
  const unit = 4 / den // beats from one line of the grid to the next
  const bar = num * unit
  const padColor = (clip && (clip.color ?? PAD_COLORS[clip.pad])) || PAD_COLORS[0]

  const [sel, setSel] = useState<Id[]>([])
  const [range, setRange] = useState<{ a: number; b: number } | null>(null) // on the pieces, while dragging
  const [hoverCut, setHoverCut] = useState<number | null>(null) // where a click would cut
  const [pick, setPick] = useState<{ a: number; b: number } | null>(null) // on the sound (source seconds)
  const [cursor, setCursor] = useState(0)
  const [loop, setLoop] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [now, setNow] = useState<number | null>(null) // number of the piece playing
  const [band, setBand] = useState<{ a: number; b: number } | null>(null)
  const [drop, setDrop] = useState<number | null>(null)
  const [hoverCur, setHoverCur] = useState('default')
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [fxOpen, setFxOpen] = useState(false)
  const [fit, setFit] = useState<number | null>(null)
  const [zoom, setZoom] = useState(1)
  const [width, setWidth] = useState(1000)
  const [scrollX, setScrollX] = useState(0)
  const [sndWidth, setSndWidth] = useState(1000)
  const [sndZoom, setSndZoom] = useState(1) // 1 = the whole sound fits
  const [sndX, setSndX] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const sndEl = useRef<HTMLDivElement>(null)
  const sndTrack = useRef<HTMLDivElement>(null)
  const sndCanvas = useRef<HTMLCanvasElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const sndHead = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // as wide as the sound above, so both waves line up
    if (fit === null && total > 0 && src) setFit(Math.max(0.25, secondsToBeats(Math.max(total, src.len * lf0), bpm)))
  }, [fit, total, bpm, src, lf0])
  const ppb1 = width / (fit ?? 8) // pixels per beat when everything fits
  const ppb = ppb1 * zoom
  useWheelZoom(scroller, { scale: ppb, min: ppb1 * 0.5, max: ppb1 * 400, onScale: (v) => setZoom(v / ppb1) })
  const pps = ppb / spb
  const view = useRef({ pps: 0, spx: 0 }) // for the moving lines, also when zoomed while it plays
  const endBeats = secondsToBeats(total, bpm)
  const W = Math.min(5e6, Math.max(width, Math.ceil((Math.ceil(endBeats / bar) * bar + bar) * ppb)))
  const srcLen = src?.len ?? 0
  const spx1 = srcLen > 0 ? sndWidth / srcLen : 1 // sound lane: pixels per source second when it all fits
  const spx = spx1 * sndZoom
  const sndMax = Math.max(spx1, Math.min(24000, 5e6 / Math.max(0.001, srcLen)))
  useWheelZoom(sndEl, { scale: spx, min: spx1, max: sndMax, onScale: (v) => setSndZoom(v / spx1) })
  view.current = { pps, spx }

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
    const ro = new ResizeObserver(() => {
      setWidth(el.clientWidth)
      if (sndEl.current) setSndWidth(sndEl.current.clientWidth)
    })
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
  // Markers, in the sound's own time (only those inside it).
  const allMarks = rp ? marksOf(rp.song, rp.cut) : null
  const myPart = (p: Project) => {
    const c = p.arrangements.flatMap((a) => a.clips).find((x) => x.id === clipId)
    return c && resolveClip(p, c)?.cut
  }
  const toSrc = (t: number) => (src ? (src.rev ? src.cut.end - t : t - src.cut.start) : 0)
  const marks = useMemo(() => (allMarks ?? []).map((t, i) => ({ i, t: toSrc(t) })).filter((m) => m.t >= 0 && m.t <= srcLen), [allMarks, srcKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const markTimes = useMemo(() => marks.map((m) => m.t), [marks])
  const wave = useMemo(() => (audio ? mono(audio) : null), [audio])
  const inPiece = (times: number[], p: Laid) =>
    times.filter((h) => h > p.from + 0.005 && h < p.to - 0.005).map((h) => (p.reverse ? p.at + (p.to - h) * p.lf : p.at + (h - p.from) * p.lf))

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
    const vx0 = sndX
    const vx1 = sndX + sndWidth
    c.width = sndWidth * dpr
    c.height = SH * dpr
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, -vx0 * dpr, 0)
    g.clearRect(vx0, 0, sndWidth, SH)
    const sr = audio.sampleRate
    // ruler (seconds: the sound itself isn't on the beat)
    g.fillStyle = C.background
    g.beginPath()
    g.roundRect(vx0, 0, sndWidth, SRH + SWH, 8)
    g.fill()
    const px = spx / lf0 // pixels per second as it plays
    const step = TICKS.find((t) => t * px >= 56) ?? TICKS[TICKS.length - 1]
    g.font = `600 11px ${FONT}`
    for (let k = Math.max(0, Math.floor(vx0 / (step * px)) - 1); k * step * px < vx1; k++) {
      const x = Math.round(k * step * px)
      const mid = Math.round((k + 0.5) * step * px)
      g.fillStyle = C.fine
      g.fillRect(x, SRH, 1, SWH)
      g.fillStyle = C.bar
      g.fillRect(x, 4, 1, SRH - 4)
      g.fillRect(mid, SRH - 6, 1, 6)
      g.fillStyle = C.ink
      g.fillText(clock(k * step, step), x + 4, 14)
    }
    g.fillStyle = C.lane
    g.fillRect(vx0, SRH, sndWidth, 1)
    // wave: quiet outside the picked part
    const mid = SRH + SWH / 2
    const amp = SWH / 2 - 6
    const px0 = pick ? pick.a * spx : -1
    const px1 = pick ? pick.b * spx : -1
    if (pick) {
      g.fillStyle = padColor
      g.fillRect(px0, SRH + 1, px1 - px0, SWH - 1)
    }
    for (let x = Math.floor(vx0); x < vx1; x++) {
      const v = level(wave, sr, src.songAt(x / spx), src.songAt((x + 1) / spx))
      g.fillStyle = x >= px0 && x < px1 ? C.wave : C.waveQuiet
      const h = Math.max(0.5, v * amp)
      g.fillRect(x, mid - h, 1, h * 2)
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
  }, [audio, src, wave, sndWidth, sndX, spx, pick, byTime, lf0, padColor])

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
    // A bar starts with a strong line and a big number, its beats have small ones. Between two beats: the middle, then quarters.
    const upx = ppb * unit
    const every = [1, 2, 4, 8, 16, 32, 64, 128].find((n) => n * num * upx >= 36) ?? 256 // bars from number to number
    for (let k = Math.max(0, Math.floor(vx0 / upx) - 1); k <= Math.ceil(vx1 / upx); k++) {
      const x = Math.round(k * upx)
      const first = k % num === 0
      if (upx >= 24) {
        const mid = Math.round((k + 0.5) * upx)
        g.fillStyle = C.bar
        g.fillRect(mid, RH - 5, 1, 5)
        g.fillStyle = C.beat
        g.globalAlpha = 0.6
        g.fillRect(mid, RH, 1, PH)
        g.globalAlpha = 1
      }
      if (upx >= 64) {
        g.fillStyle = C.fine
        for (const q of [0.25, 0.75]) g.fillRect(Math.round((k + q) * upx), RH, 1, PH)
      }
      if (!first && upx < 8) continue
      if (first && num * upx < 8 && (k / num) % every) continue
      g.fillStyle = first ? C.bar : C.beat
      g.fillRect(first ? x - 1 : x, RH, first ? 2 : 1, PH)
      g.fillStyle = first ? C.ink : C.bar
      g.fillRect(first ? x - 1 : x, first ? 3 : 11, first ? 2 : 1, RH - (first ? 3 : 11))
      if (first && (k / num) % every === 0) {
        g.font = `800 14px ${FONT}`
        g.fillStyle = C.ink
        g.fillText(String(k / num + 1), x + 5, 16)
      } else if (!first && upx >= 26) {
        g.font = `600 9px ${FONT}`
        g.globalAlpha = 0.65
        g.fillStyle = C.ink
        g.fillText(String((k % num) + 1), x + 4, 17)
        g.globalAlpha = 1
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
      // the grid goes on through the piece, behind its wave
      g.fillStyle = C.ink
      for (let k = Math.floor(Math.max(x0, vx0) / upx); k * upx < Math.min(x0 + w, vx1); k++) {
        const first = k % num === 0
        if (first ? num * upx >= 8 : upx >= 8) {
          g.globalAlpha = first ? 0.4 : 0.2
          g.fillRect(Math.round(k * upx) - (first ? 1 : 0), y0 + STRIP, first ? 2 : 1, h - STRIP)
        }
        if (upx >= 24) {
          g.globalAlpha = 0.1
          g.fillRect(Math.round((k + 0.5) * upx), y0 + STRIP, 1, h - STRIP)
        }
      }
      g.globalAlpha = 1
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
      // markers
      g.fillStyle = C.select
      for (const t of inPiece(markTimes, s)) for (let y = y0 + STRIP; y < y0 + h; y += 7) g.fillRect(Math.round(t * pps) - 1, y, 2, 4)
      // number and signs
      if (w > 16) {
        g.font = `800 11px ${FONT}`
        g.fillStyle = on && !isNow ? C.lane : C.ink
        g.fillText(String(s.n ?? ''), x0 + 6, y0 + 16)
        const signs = [s.mute ? 'M' : '', s.reverse ? 'R' : '', s.pitch ? signed(s.pitch) : '', s.fx?.some((f) => f.on) ? 'FX' : ''].filter(Boolean).join(' ')
        if (signs && w > 40) {
          const tw = g.measureText(signs).width
          g.fillText(signs, x0 + w - tw - 6, y0 + 16)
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
  }, [lay, audio, src, wave, width, scrollX, ppb, pps, sel, playing, now, markTimes, num, unit]) // eslint-disable-line react-hooks/exhaustive-deps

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
      const mark = nearest(inPiece(markTimes, p), t, 10 / pps)
      if (mark !== null) return mark
      let best: number | null = null
      let bd = 10 / pps
      for (const h of inPiece(hitsSrc, p)) {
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
  /** Sound lane: source time under the mouse. */
  const srcAt = (clientX: number) => (clientX - sndTrack.current!.getBoundingClientRect().left) / spx
  /** Sound lane: hits pull within 8 px (Alt: free). */
  function snapSrc(t: number, free: boolean) {
    if (free || !src) return t
    const mark = nearest(markTimes, t, 10 / spx)
    if (mark !== null) return mark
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

  // ---------- listening ----------
  const players = useRef<Tone.Player[]>([])
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const raf = useRef(0)
  const nowRef = useRef<number | null>(null)
  /** Where in the sound it plays right now (null: it doesn't). */
  const srcNow = useRef<number | null>(null)
  /** The same on the pieces (played seconds). */
  const headNow = useRef<number | null>(null)
  /** All of it plays (not just one piece). */
  const playsAll = useRef(false)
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
    srcNow.current = null
    headNow.current = null
    playsAll.current = false
    setNow(null)
    setPlaying(false)
  }
  /** Play from…to (played seconds). only: just these pieces; extra: these slices instead (a picked part). */
  async function run(from: number, to: number, again: boolean, only?: Id[], extra?: ChopSlice[]) {
    stopPreview()
    playsAll.current = !only && !extra
    const s = useStore.getState()
    const a = currentArrangement(s)
    const c0 = a.clips.find((x) => x.id === clipId)
    const m = rp && s.media[rp.song.id]
    if (!c0?.chop || !m || to - from < 0.01) return void (playsAll.current = false)
    const slices = extra ?? (only ? c0.chop.slices.filter((x) => only.includes(x.id)) : c0.chop.slices)
    const c = { ...c0, start: 0, offset: 0, length: 1e6, chop: { ...c0.chop, slices } }
    const L = layout(s.project, a, c)
    await wake()
    const evs = chopEvents(s.project, a, c)
    const ready = await Promise.all(evs.map((e) => renderSound(m.buffer, e.cut, e.sound, e.song.bpm, s.project.bpm).catch(() => null)))
    const t0 = Tone.now() + 0.05
    const out = getMaster().input
    let over = 0
    evs.forEach((e, i) => {
      const r = ready[i]
      if (!r) return
      const st0 = beatsToSeconds(e.startBeat, bpm)
      const en0 = st0 + beatsToSeconds(e.lengthBeats, bpm)
      const st = Math.max(st0, from)
      // Effects ring out past the end of what is played.
      const en = e.tail && en0 - e.tail < to + 2e-3 && !again ? en0 : Math.min(en0, to)
      over = Math.max(over, en - to)
      if (en - st < 0.005) return
      const pl = new Tone.Player(r.buffer).connect(out)
      pl.playbackRate = r.rate
      pl.volume.value = e.sound.gain
      pl.fadeIn = (st === st0 && e.fadeIn) || 0.003
      pl.fadeOut = (en === en0 && e.fadeOut) || 0.004
      pl.start(t0 + (st - from), (e.offset + st - st0) * r.rate, (en - st) * r.rate)
      players.current.push(pl)
    })
    setPlaying(true)
    const tick = () => {
      const t = Math.min(to, from + (Tone.now() - t0))
      if (!extra) headNow.current = Math.max(from, t)
      if (head.current && !extra) {
        head.current.style.display = 'block'
        head.current.style.transform = `translateX(${t * view.current.pps}px)`
      }
      const u = Math.min(t, to - 1e-3) // while effects ring out, still the last piece
      const p = (extra ? L : layNow()).find((x) => u >= x.at && u < x.at + x.dur)
      if (sndHead.current && p) {
        const sp = p.reverse ? p.to - (t - p.at) / p.lf : p.from + (t - p.at) / p.lf
        srcNow.current = sp
        sndHead.current.style.display = 'block'
        sndHead.current.style.transform = `translateX(${sp * view.current.spx}px)`
      }
      const n = !extra && p ? (p.n ?? null) : null
      if (n !== nowRef.current) {
        nowRef.current = n
        setNow(n)
      }
      raf.current = requestAnimationFrame(tick)
    }
    tick()
    timers.current.push(setTimeout(() => (again ? run(0, to, true) : stopPreview()), (to - from + over + 0.05) * 1000))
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
    follow(move, (ev) => onUp(ev, moved))
  }

  /** On a wave: a click cuts there, a drag makes that part its own piece. */
  function cutDown(e: React.PointerEvent, clicked: Laid) {
    setHoverCut(null)
    dragPart(e, {
      part: null,
      length: Infinity,
      at: timeAt,
      snap: (t, free) => {
        const p = lay.find((x) => t >= x.at && t <= x.at + x.dur)
        return p ? cutAt(p, t, free) : snapT(t, free)
      },
      view: scroller.current!,
      scrollBy: (px) => void (scroller.current!.scrollLeft += px),
      onChange: setRange,
      onUp: (r, moved, t) => {
        setRange(null)
        if (moved) return r && cutOut(r.a, r.b)
        const c = cutPoint(clicked, t, e.altKey)
        if (c !== null) cutHere(clicked, c)
      },
    })
  }

  function onDown(e: React.PointerEvent) {
    if (wheelPan(e, scroller.current) || e.button !== 0) return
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
    const ctrl = e.ctrlKey || e.metaKey
    const h = hit(e.clientX, e.clientY)
    if (!h) {
      const keep = e.shiftKey || ctrl ? sel : []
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
    const { p } = h
    const zone = ctrl ? 'head' : h.zone // Ctrl: anywhere on a piece chooses it too
    if (zone === 'body') return cutDown(e, p)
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
    // strip: choose (Ctrl or Shift: one more, or one less), then drag to move (Ctrl: a copy); the drop line shows where it lands
    const was = sel.includes(p.id)
    let ids = was ? sel : e.shiftKey || ctrl ? [...sel, p.id] : [p.id]
    if (e.shiftKey && sel.includes(p.id)) ids = sel.filter((x) => x !== p.id)
    setSel(ids)
    if (!ids.includes(p.id)) return
    const from = slicesNow()
    const key = `chop-move-${uid()}`
    const copy = ctrl ? ids.map(() => uid()) : undefined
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
          // Ctrl or Shift: only choosing, nothing plays
          if (ctrl && was) setSel(ids.filter((x) => x !== p.id))
          if (ctrl || e.shiftKey) return
          setSel([p.id])
          setCursor(p.at)
          audition(p)
        }
      },
      x0,
    )
  }

  function onMenu(e: React.MouseEvent) {
    e.preventDefault()
    const h = hit(e.clientX, e.clientY)
    if (!h) return
    if (!sel.includes(h.p.id)) setSel([h.p.id])
    setMenu({ x: e.clientX, y: e.clientY })
  }

  function onHover(e: React.PointerEvent) {
    setHoverCut(null)
    if (e.buttons || (e.target as Element).closest('.chop-seam')) return
    const r = track.current!.getBoundingClientRect()
    if (e.clientY - r.top < RH) return setHoverCur('pointer')
    const h = hit(e.clientX, e.clientY)
    const ctrl = e.ctrlKey || e.metaKey
    setHoverCur(!h ? 'default' : ctrl ? 'pointer' : h.zone === 'head' ? 'grab' : h.zone === 'body' ? 'crosshair' : 'ew-resize')
    if (h?.zone === 'body' && !ctrl && e.pointerType !== 'touch') setHoverCut(cutPoint(h.p, timeAt(e.clientX), e.altKey))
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
    // show it, when it landed outside the view
    requestAnimationFrame(() => {
      const sc = scroller.current
      const x = at * view.current.pps
      const w = (b - a) * lf0 * view.current.pps
      if (sc && (x < sc.scrollLeft || x + w > sc.scrollLeft + sc.clientWidth)) sc.scrollLeft = x + Math.min(w, sc.clientWidth * 0.8) - sc.clientWidth * 0.9
    })
  }
  function onSndDown(e: React.PointerEvent) {
    if (wheelPan(e, sndEl.current) || e.button !== 0 || !src) return
    e.preventDefault()
    const old = pick
    // Dragged down into the pieces: the part lands there.
    let at: number | null = null
    const fromPart = !!old && srcAt(e.clientX) >= old.a && srcAt(e.clientX) <= old.b && !(e.target as Element).closest('[data-part]')
    dragPart(e, {
      part: old,
      length: src.len,
      at: srcAt,
      snap: snapSrc,
      view: sndEl.current!,
      scrollBy: (px) => void (sndEl.current!.scrollLeft += px),
      onChange: setPick,
      elsewhere: (ev) => {
        const sc = scroller.current
        const r = sc?.getBoundingClientRect()
        const over = fromPart && !e.shiftKey && !!sc && !!r && ev.clientY >= r.top && ev.clientY <= r.bottom
        if (over) {
          if (ev.clientX > r.right - 30) sc.scrollLeft += 14
          else if (ev.clientX < r.left + 30) sc.scrollLeft -= 14
        }
        at = over ? snapT(timeAt(ev.clientX), ev.altKey) : null
        setDrop(at)
        return over
      },
      onUp: (p, moved, t) => {
        setDrop(null)
        if (at !== null && old) return addPick(old.a, old.b, at)
        if (p && (moved || fromPart)) return hearPick(p.a, p.b)
        if (moved || (e.target as Element).closest('[data-part]')) return
        // a click picks from here to the next hit
        const a = snapSrc(t, e.altKey)
        const b = [...hitsSrc, src.len].find((h) => h > a + 0.02) ?? src.len
        setPick({ a, b })
        hearPick(a, b)
      },
    })
  }
  /** A marker where it plays; else at the picked part's start, else in the middle of what shows. */
  function markHere() {
    if (!src || !rp) return
    addMark(rp.song.id, src.songAt(clamp(srcNow.current ?? pick?.a ?? (sndX + sndWidth / 2) / spx, 0, src.len)), myPart)
  }
  /** Arrow keys on a grip: by pixels, so finer when zoomed in. */
  const stepEdge = (r: { a: number; b: number }, edge: 'start' | 'end', d: number, len: number) =>
    edge === 'start' ? { ...r, a: clamp(r.a + d, 0, r.b - 0.01) } : { ...r, b: clamp(r.b + d, r.a + 0.01, len) }
  const stepPick = (edge: 'start' | 'end', px: number) => pick && setPick(stepEdge(pick, edge, px / spx, srcLen))
  function zoomToPick() {
    if (!pick) return
    const px = clamp((sndWidth * 0.7) / (pick.b - pick.a), spx1, sndMax)
    setSndZoom(px / spx1)
    requestAnimationFrame(() => {
      if (sndEl.current) sndEl.current.scrollLeft = pick.a * px - sndWidth * 0.15
    })
  }

  // ---------- actions ----------
  /** Where a click at t cuts piece p: what is near it, but never so close to an end that nothing would happen. */
  function cutPoint(p: Laid, t: number, free: boolean) {
    const inside = (x: number) => x > p.at + 0.01 && x < p.at + p.dur - 0.01
    const c = cutAt(p, t, free)
    return inside(c) ? c : inside(t) ? t : null
  }
  /** Cut piece p at t and choose what comes after the cut. While it all plays, it plays on; else you hear the new piece. */
  function cutHere(p: Laid, t: number) {
    const [id] = cutPieces(clipId, [t], [p.id])
    useStore.getState().endGesture()
    if (!id) return
    setSel([id])
    const q = layNow().find((x) => x.id === id)
    if (q && !playsAll.current) run(q.at, q.at + q.dur, false, [id])
  }
  /** Make a…b its own piece. */
  function cutOut(a: number, b: number) {
    cutPieces(clipId, [a, b], lay.filter((x) => x.at < b && x.at + x.dur > a).map((x) => x.id))
    useStore.getState().endGesture()
    const made = layNow().filter((x) => x.at >= a - 3e-3 && x.at + x.dur <= b + 3e-3)
    setSel(made.map((x) => x.id))
    setCursor(a)
    run(a, b, false)
  }
  const unCut = (l: Laid) => {
    const id = joinNext(clipId, l.id)
    if (id) setSel([id])
  }

  /** Hear the chosen piece as it is now (not when several are chosen). */
  const hearOne = () => {
    const q = sel.length === 1 && layNow().find((x) => x.id === sel[0])
    if (q) audition(q)
    else stopPreview()
  }

  const act = {
    /** Where it plays; else at the line; else the chosen pieces in half. */
    cut: () => {
      const t = headNow.current ?? cursor
      for (const p of byTime) {
        const c = cutPoint(p, t, false)
        if (c !== null) return cutHere(p, c)
      }
      if (!selected.length || headNow.current !== null) return
      cutPieces(
        clipId,
        selected.map((p) => cutAt(p, p.at + p.dur / 2, true)),
        sel,
      )
      useStore.getState().endGesture()
    },
    del: () => {
      if (sel.length) {
        deletePieces(clipId, sel)
        setSel([])
      }
    },
    dup: () => sel.length && setSel(duplicatePieces(clipId, sel)),
    copy: () => selected.length && (clipboard = copyOf(selected)),
    paste: () => clipboard.length && setSel(pastePieces(clipId, clipboard, cursor)),
    join: () => {
      const ids = sel.length > 1 ? joinPieces(clipId, sel) : chosen && joinNext(clipId, chosen.id)
      if (!ids) return
      setSel([ids].flat())
      useStore.getState().endGesture()
      if (playing) stopPreview()
    },
    mute: () => {
      const all = selected.length > 0 && selected.every((x) => x.mute)
      setSlices(clipId, sel, () => ({ mute: !all || undefined }))
    },
    reverse: () => {
      const all = selected.length > 0 && selected.every((x) => x.reverse)
      setSlices(clipId, sel, () => ({ reverse: !all || undefined }))
    },
    pitch: (d: number) => setSlices(clipId, sel, (x) => ({ pitch: clamp((x.pitch ?? 0) + d, -12, 12) || undefined })),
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
    mark: markHere,
    /** All pieces onto the beat. */
    fit: () => {
      const on = playsAll.current
      stopPreview()
      fitPieces(clipId)
      setCursor(0)
      if (on) run(0, totalOf(layNow()), loop)
    },
    /** Only the chosen pieces. */
    fitSel: () => {
      if (!sel.length) return
      fitEach(clipId, sel)
      hearOne()
    },
    /** The chosen pieces last longer or shorter. */
    length: (fn: (n: number) => number | null | undefined) => {
      setPieceLength(clipId, sel, fn)
      hearOne()
    },
    add: () => pick && addPick(pick.a, pick.b, total),
    loop: () => setLoop((v) => !v),
  }

  /** Not while a cut between two pieces has the focus: there the arrows move the cut. */
  const offSeam = (f: () => unknown) => (e: KeyboardEvent) => ((e.target as Element | null)?.closest?.('.chop-seam') ? false : f())
  const keys: Handlers = {
    'chop.play': togglePlay,
    'chop.add': () => (pick ? act.add() : false),
    'chop.mark': act.mark,
    'chop.split': act.cut,
    'chop.fit': act.fit,
    'chop.fitOne': act.fitSel,
    'chop.join': act.join,
    'chop.mute': act.mute,
    'chop.reverse': act.reverse,
    'chop.loop': act.loop,
    'chop.duplicate': act.dup,
    'chop.copy': act.copy,
    'chop.paste': act.paste,
    'chop.all': act.all,
    'chop.delete': act.del,
    'chop.pitchUp': () => act.pitch(1),
    'chop.pitchDown': () => act.pitch(-1),
    'chop.prev': offSeam(() => act.step(-1)),
    'chop.next': offSeam(() => act.step(1)),
    'chop.left': offSeam(() => act.nudge(-1)),
    'chop.right': offSeam(() => act.nudge(1)),
    'chop.pick': (e) => act.pick(Number(e.key) - 1),
  }

  if (!clip) return null
  const has = selected.length > 0
  const pitchV = chosen?.pitch ?? 0
  const pickSeconds = (pick ? pick.b - pick.a : srcLen) * lf0
  const allMute = has && selected.every((x) => x.mute)
  const allRev = has && selected.every((x) => x.reverse)
  const inTime = byTime.filter((x) => sel.includes(x.id))
  const joinable = inTime.length > 1 ? inTime.some((x, i) => i > 0 && canFuse(inTime[i - 1], x)) : !!chosen && lay.some((x) => x.id !== chosen.id && Math.abs(x.at - (chosen.at + chosen.dur)) < 2e-3 && canFuse(chosen, x))

  const item = (name: string, f: () => unknown, action?: ActionId, on?: boolean) => (
    <MenuItem action={action} on={on} danger={name === 'Delete'} onClick={() => (setMenu(null), f())}>
      {name}
    </MenuItem>
  )

  return (
    <Dialog label="Chop" className="chop-win" onClose={close} keys={keys} undo stay>
        <header className="chop-head">
          <CloseLight onClick={close} title={tip('Close', 'app.close')} />
          <span className="swatch" style={{ background: padColor }} aria-hidden="true" />
          <h2>Chop</h2>
          <span className="chop-name">{clipLabel(project, clip)}</span>
          <span className="spacer" />
          <Button look="quiet" onClick={() => useStore.getState().undo()} disabled={!canUndo} title={tip('Undo', 'app.undo')}>
            Undo
          </Button>
        </header>

        <div className="chop-body">
          <div className="chop-lanehead">
            <span>Sound</span>
            <span className="spacer" />
            <span className="chop-lcdtext" title={pick ? 'Picked part' : 'Whole sound'}>
              {seconds(pickSeconds)}
            </span>
            <Button onClick={act.mark} title={tip('Add a marker where it plays. Or double-click the wave', 'chop.mark')}>
              Marker
            </Button>
            <Button disabled={!pick && sndZoom <= 1.001} onClick={() => (sndZoom > 1.001 ? setSndZoom(1) : zoomToPick())} title={sndZoom > 1.001 ? 'Show the whole sound' : 'Zoom to the picked part (or turn the mouse wheel)'}>
              {sndZoom > 1.001 ? 'Whole sound' : 'Zoom to part'}
            </Button>
            <Button disabled={!pick} onClick={() => pick && hearPick(pick.a, pick.b)} title="Hear the picked part">
              Hear part
            </Button>
            <Button disabled={!pick} onClick={act.add} title={tip('Put it at the end. Or drag it into the pieces', 'chop.add')}>
              Add part
            </Button>
          </div>
          <div className="chop-sound" ref={sndEl} onScroll={(e) => setSndX(e.currentTarget.scrollLeft)}>
            <div className="chop-track" ref={sndTrack} style={{ width: sndZoom > 1 ? srcLen * spx : '100%', height: SH }} onPointerDown={onSndDown} onDoubleClick={(e) => src && rp && !(e.target as Element).closest('[data-part]') && addMark(rp.song.id, src.songAt(clamp(snapSrc(srcAt(e.clientX), e.altKey), 0, src.len)), myPart)}>
              <canvas ref={sndCanvas} style={{ position: 'absolute', left: sndX, top: 0, width: sndWidth, height: SH }} />
              {pick && (
                <>
                  <div className="chop-pick" style={{ left: pick.a * spx, width: (pick.b - pick.a) * spx, top: SRH, height: SWH }} />
                  <PartGrips x0={pick.a * spx} x1={pick.b * spx} top={SRH} bottom={SBH} width={Math.max(sndWidth, srcLen * spx)} label={(edge) => seconds(pick[edge === 'start' ? 'a' : 'b'] * lf0)} onStep={stepPick} />
                </>
              )}
              {rp && allMarks && (
                <PartMarks
                  marks={markTimes}
                  x={(t) => t * spx}
                  top={SRH}
                  bottom={SBH}
                  at={srcAt}
                  snap={(t, free) => (free ? t : (nearest(hitsSrc, t, 8 / spx) ?? t))}
                  onMove={(i, t, key) => src && setMarks(rp.song.id, allMarks.map((m, k) => (k === marks[i].i ? src.songAt(clamp(t, 0, src.len)) : m)), key, myPart)}
                  onDelete={(i) => setMarks(rp.song.id, allMarks.filter((_, k) => k !== marks[i].i), undefined, myPart)}
                />
              )}
              <div className="chop-head-line" ref={sndHead} style={{ top: SRH, bottom: 'auto', height: SWH }} />
            </div>
          </div>

          <div className="chop-lanehead">
            <span>Pieces</span>
            <span className="spacer" />
            <Dropdown label="Beats in a bar" value={`${num}/${den}`} title="Beats in a bar" onChange={(e) => {
              const [n, d] = e.target.value.split('/').map(Number)
              setMeter(clipId, { num: n, den: d })
            }}>
              {[...new Set([...METERS, `${num}/${den}`])].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </Dropdown>
            <Button icon="fit" disabled={!lay.length} onClick={act.fit} title={tip('Stretch all pieces so they land on the beat and fill whole bars. The pitch stays', 'chop.fit')}>
              Fit all
            </Button>
            <Button look="main" icon="cut" onClick={act.cut} title={tip('Cut where it plays, or at the line. Or click the wave; drag to cut out a part', 'chop.split')}>
              Cut
            </Button>
          </div>
          <div className="chop-scroll" ref={scroller} onScroll={(e) => setScrollX(e.currentTarget.scrollLeft)}>
            <div className="chop-track" ref={track} style={{ width: W, height: H, cursor: hoverCur }} onPointerDown={onDown} onContextMenu={onMenu} onPointerMove={onHover} onPointerLeave={() => setHoverCut(null)}>
              <canvas ref={canvas} style={{ position: 'absolute', left: scrollX, top: 0, width, height: H }} />
              {band && <div className="chop-band" style={{ left: band.a * pps, width: (band.b - band.a) * pps }} />}
              {range && <div className="chop-range" style={{ left: range.a * pps, width: Math.max(1, (range.b - range.a) * pps) }} />}
              {hoverCut !== null && !range && (
                <div className="chop-cutline" style={{ left: hoverCut * pps }}>
                  <Icon name="cut" />
                </div>
              )}
              <div className="chop-cursor" style={{ left: cursor * pps }} />
              {seams.map(({ l, r, t }) => (
                <button
                  key={`${l.id}-${r.id}`}
                  className="chop-seam"
                  style={{ left: t * pps }}
                  onPointerDown={(e) => onSeamDown(e, l, r)}
                  onKeyDown={(e) => onSeamKey(e, l, r)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    unCut(l)
                  }}
                  title="Drag to move the cut · right-click to remove it"
                  aria-label={`Cut between ${l.n} and ${r.n}`}
                />
              ))}
              {drop !== null && <div className="chop-drop" style={{ left: drop * pps }} />}
              <div className="chop-head-line" ref={head} />
            </div>
          </div>

          <div className="chop-actions">
            <span className="chop-no">
              No. <b>{selected.length === 1 ? chosen?.n : selected.length > 1 ? `${selected.length}×` : '–'}</b>
            </span>
            <Button icon="repeat" disabled={!has} onClick={act.dup} title={tip('Play it again right after', 'chop.duplicate')}>
              Duplicate
            </Button>
            <Button icon="mute" on={allMute} disabled={!has} onClick={act.mute} title={tip('Silent, but keeps its space', 'chop.mute')}>
              Mute
            </Button>
            <Button icon="reverse" on={allRev} disabled={!has} onClick={act.reverse} title={tip('Plays backwards', 'chop.reverse')}>
              Reverse
            </Button>
            <Button icon="join" disabled={!joinable} onClick={act.join} title={joinable || !has ? tip(selected.length > 1 ? 'Join the chosen pieces' : 'Join with the next piece', 'chop.join') : 'Only pieces that follow each other in the sound can be joined'}>
              Join
            </Button>
            <Button icon="trash" disabled={!has} onClick={act.del} title={tip('Delete', 'chop.delete')}>
              Delete
            </Button>
            <Button chosen={fxOpen && has} disabled={!has} onClick={() => setFxOpen(!fxOpen)} aria-expanded={fxOpen && has} title="Effects on the chosen pieces">
              Effects
            </Button>
            <ValueControl
              label="Pitch"
              value={pitchV}
              min={-12}
              max={12}
              step={1}
              def={0}
              disabled={!has}
              format={semis}
              onChange={(v) => setSlices(clipId, sel, () => ({ pitch: v || undefined }), `chop-pitch-${clipId}`)}
              title="Pitch in semitones (− / +)"
            />
            <div className="chop-len" role="group" aria-label="Length" title="How long it plays. The pitch stays the same">
              <span>Length</span>
              <Button className="only-icon" disabled={!has} onClick={() => act.length(shorter)} aria-label="Shorter" title="Shorter">
                −
              </Button>
              <b>{chosen ? barsOrBeats(secondsToBeats(chosen.dur, bpm), bar) : '–'}</b>
              <Button className="only-icon" disabled={!has} onClick={() => act.length(longer)} aria-label="Longer" title="Longer">
                +
              </Button>
              <Button icon="fit" disabled={!has} onClick={act.fitSel} title={tip('Stretch only the chosen pieces to the closest length on the beat', 'chop.fitOne')}>
                Fit
              </Button>
              <Button disabled={!selected.some((x) => x.stretch)} onClick={() => act.length(() => null)} title="Back to its own length">
                Original
              </Button>
            </div>
            <Swatches colors={COLORS} value={chosen && colorsOf(chosen).body} disabled={!has} onPick={act.color} />
          </div>

          {fxOpen && chosen && <FxRack key={sel.join()} fx={chosen.fx ?? []} onChange={(fx) => setPieceFx(clipId, sel, slicesNow().find((x) => x.id === chosen.id)?.fx ?? [], fx, `chop-fx-${sel.join()}`)} onEnd={hearOne} />}

          <footer className="chop-foot">
            <button className={`chop-play ${playing ? 'on' : ''}`} onClick={togglePlay} aria-label={playing ? 'Stop' : 'Play'} title={tip(playing ? 'Stop' : 'Play', 'chop.play')}>
              {playing ? <StopIcon size={26} /> : <PlayIcon size={26} />}
            </button>
            <button className={`chop-loop ${loop ? 'on' : ''}`} onClick={act.loop} aria-pressed={loop} aria-label="Loop" title={tip('Loop', 'chop.loop')}>
              <Icon name="loop" />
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
                <span>{barsAndBeats(endBeats, bar)}</span>
              </div>
            </div>
            <span className="spacer" />
            <Button look="quiet" onClick={() => (stopPreview(), resetChop(clipId), close())} title="Throw the chop away: the clip plays like before">
              Reset
            </Button>
            <Button look="main" size="large" onClick={close} title={tip('Done', 'app.close')}>
              Done
            </Button>
          </footer>
        </div>
        {menu && (
          <Menu at={menu} label="Piece" onClose={() => setMenu(null)}>
            {item('Effects', () => setFxOpen(true))}
            <MenuLine />
            {item('Duplicate', act.dup, 'chop.duplicate')}
            {item('Mute', act.mute, 'chop.mute', allMute)}
            {item('Reverse', act.reverse, 'chop.reverse', allRev)}
            {item('Fit to the beat', act.fitSel, 'chop.fitOne')}
            {joinable && item('Join', act.join, 'chop.join')}
            <MenuLine />
            {item('Delete', act.del, 'chop.delete')}
          </Menu>
        )}
    </Dialog>
  )
}
