import { useEffect, useMemo, useRef, useState } from 'react'
import * as Tone from 'tone'
import { PAD_COLORS, currentArrangement, useArrangement, useStore, type ChopSlice, type Clip, type Id } from '../store'
import {
  chopEvents,
  editRange,
  insertSlices,
  joinSlices,
  layout,
  moveEdge,
  moveSlices,
  resetChop,
  sliceCut,
  sourceOf,
  splitAtTime,
  splitTimes,
  startChop,
  totalOf,
  type Laid,
} from '../project/chop'
import { beatsToSeconds, resolvePad, secondsToBeats } from '../project/sound'
import { detectHits } from '../audio/onsets'
import { renderSound } from '../audio/renderSound'
import { getMaster, wake } from '../audio/engine'
import { stopPlaylist } from '../audio/transport'
import { clipLabel } from './Playlist'
import { PlayIcon, StopIcon } from './Waveform'
import './ChopWindow.css'

/**
 * Chop a playlist clip. Two lanes:
 * - Source: the clip's whole sound. Pick a part and drag it into the sequence (or Enter).
 * - Sequence: the pieces as they play. Select, move, repeat, mute, reverse, pitch, color;
 *   drag the edges between pieces to move a cut; slice by hits or by the grid.
 * Only this clip changes; the pad stays as it is.
 */

const SNAPS: [string, number][] = [
  ['Off', 0],
  ['Bar', 4],
  ['Beat', 1],
  ['1/2', 0.5],
  ['1/4', 0.25],
  ['1/8', 0.125],
  ['1/16', 0.0625],
]
const SLICES: [string, string][] = [
  ['hits', 'Hits'],
  ['g4', 'Every bar'],
  ['g1', 'Every beat'],
  ['g0.5', 'Every 1/2 beat'],
  ['g0.25', 'Every 1/4 beat'],
  ['n2', '2 equal'],
  ['n4', '4 equal'],
  ['n8', '8 equal'],
  ['n16', '16 equal'],
]
const SH = 64 // source lane
const RH = 18 // ruler
const PH = 150 // pieces
const H = RH + PH
const COL = '#7c6cdc'
let clipboard: ChopSlice[] = []

export function ChopWindow() {
  const clipId = useStore((s) => s.chopClip)
  if (!clipId) return null
  return <ChopEditor key={clipId} clipId={clipId} />
}

/** Lowest and highest sample between two song times. */
function peak(d: Float32Array, sr: number, t0: number, t1: number): [number, number] {
  const a = Math.min(t0, t1)
  const b = Math.max(t0, t1)
  const i0 = Math.max(0, Math.floor(a * sr))
  const i1 = Math.min(d.length, Math.max(i0 + 1, Math.ceil(b * sr)))
  const step = Math.max(1, Math.floor((i1 - i0) / 160))
  let lo = 0
  let hi = 0
  for (let i = i0; i < i1; i += step) {
    const v = d[i]
    if (v < lo) lo = v
    else if (v > hi) hi = v
  }
  return [lo, hi]
}

const fmtSigned = (v: number, unit: string) => `${v > 0 ? '+' : ''}${v} ${unit}`

function ChopEditor({ clipId }: { clipId: Id }) {
  const project = useStore((s) => s.project)
  const arr = useArrangement()
  const clip = arr.clips.find((c) => c.id === clipId)
  const rp = clip ? resolvePad(project, clip.songId, clip.pad) : null
  const media = useStore((s) => (rp ? s.media[rp.song.id] : undefined))
  const lay = useMemo(() => (clip ? layout(project, arr, clip) : []), [project, arr, clip])
  const src = useMemo(() => (clip ? sourceOf(project, arr, clip) : null), [project, arr, clip])
  const total = totalOf(lay)
  const bpm = project.bpm

  const [snap, setSnap] = useState(0.25)
  const [zoom, setZoom] = useState(1)
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null)
  const [srcSel, setSrcSel] = useState<{ a: number; b: number } | null>(null)
  const [cursor, setCursor] = useState(0)
  const [loop, setLoop] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [drop, setDrop] = useState<number | null>(null)
  const [hold, setHold] = useState<number | null>(null) // keeps the scale still while an edge is dragged
  const [width, setWidth] = useState(1000)
  const scroller = useRef<HTMLDivElement>(null)
  const seqEl = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const srcCanvas = useRef<HTMLCanvasElement>(null)
  const srcEl = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const srcHead = useRef<HTMLDivElement>(null)

  const W = Math.min(16000, Math.round(width * zoom))
  const span = Math.max(total, hold ?? 0)
  const pps = span > 0 ? W / span : 1 // pixels per played second
  const spx = src && src.len > 0 ? width / src.len : 1 // pixels per source second
  const close = () => {
    stopPreview()
    useStore.getState().set({ chopClip: null })
  }

  // Opening it: everything goes quiet, and the clip gets its chop.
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

  // Where sounds start in the source: cuts snap to them.
  const hits = useMemo(() => {
    if (!media || !src || src.len < 0.05) return [] as number[]
    try {
      const a = Math.min(src.songAt(0), src.songAt(src.len))
      return detectHits(media.buffer, a, a + src.len, 1)
        .map((t) => (src.rev ? src.len - (t - a) : t - a))
        .filter((s) => s > 0.01 && s < src.len - 0.01)
        .sort((x, y) => x - y)
    } catch {
      return []
    }
  }, [media, src])

  // ---------- drawing: sequence ----------
  useEffect(() => {
    const c = canvas.current
    if (!c || !media || !clip || !src) return
    const dpr = window.devicePixelRatio || 1
    c.width = W * dpr
    c.height = H * dpr
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, W, H)
    const d = media.buffer.getChannelData(0)
    const sr = media.buffer.sampleRate
    const mid = RH + PH / 2 + 4
    const amp = PH / 2 - 16

    // ruler and grid
    g.fillStyle = 'rgba(38,35,47,0.04)'
    g.fillRect(0, 0, W, RH)
    const spb = 60 / bpm
    const beatPx = spb * pps
    const every = beatPx < 6 ? 4 : 1
    g.font = '10px Inter, system-ui'
    for (let k = 0; k * spb <= span + 1e-6; k += every) {
      const x = Math.round(k * spb * pps) + 0.5
      const bar = k % 4 === 0
      g.fillStyle = bar ? 'rgba(38,35,47,0.22)' : 'rgba(38,35,47,0.08)'
      g.fillRect(x - 0.5, RH, 1, PH)
      g.fillStyle = bar ? 'rgba(38,35,47,0.45)' : 'rgba(38,35,47,0.2)'
      g.fillRect(x - 0.5, bar ? 4 : 11, 1, bar ? RH - 4 : RH - 11)
      if (bar && beatPx * 4 > 26) {
        g.fillStyle = 'rgba(38,35,47,0.7)'
        g.fillText(String(k / 4 + 1), x + 3, 12)
      } else if (!bar && beatPx > 34) {
        g.fillStyle = 'rgba(38,35,47,0.35)'
        g.fillText(`${Math.floor(k / 4) + 1}.${(k % 4) + 1}`, x + 3, 14)
      }
    }
    g.fillStyle = 'rgba(38,35,47,0.12)'
    g.fillRect(0, RH - 1, W, 1)

    lay.forEach((s, n) => {
      const x0 = s.at * pps
      const x1 = (s.at + s.dur) * pps
      const w = x1 - x0
      const col = s.color ?? COL
      g.globalAlpha = s.mute ? 0.05 : 0.13
      g.fillStyle = col
      g.fillRect(x0, RH, w, PH)
      // waveform: source time runs from→to, or to→from when reversed
      g.globalAlpha = s.mute ? 0.22 : 0.85
      const len = s.to - s.from
      for (let x = Math.floor(x0); x < x1; x++) {
        const f0 = Math.max(0, (x - x0) / w)
        const f1 = Math.min(1, (x + 1 - x0) / w)
        const s0 = s.reverse ? s.to - f1 * len : s.from + f0 * len
        const s1 = s.reverse ? s.to - f0 * len : s.from + f1 * len
        const [lo, hi] = peak(d, sr, src.songAt(s0), src.songAt(s1))
        g.fillRect(x, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp))
      }
      g.globalAlpha = 1
      // edge, number, marks
      g.fillStyle = 'rgba(38,35,47,0.5)'
      g.fillRect(Math.round(x0), RH, 1, PH)
      if (w > 16) {
        const label = String(n + 1)
        g.font = '600 10px Inter, system-ui'
        const tw = g.measureText(label).width
        g.fillStyle = col
        g.globalAlpha = s.mute ? 0.4 : 1
        g.beginPath()
        g.roundRect(x0 + 3, RH + 4, tw + 8, 14, 4)
        g.fill()
        g.globalAlpha = 1
        g.fillStyle = '#fff'
        g.fillText(label, x0 + 7, RH + 14.5)
      }
      const tags = [s.reverse ? '◀' : '', s.pitch ? fmtSigned(s.pitch, 'st') : '', s.gain ? fmtSigned(s.gain, 'dB') : '', s.mute ? 'M' : ''].filter(Boolean).join('  ')
      if (tags && w > 34) {
        g.font = '10px Inter, system-ui'
        g.fillStyle = 'rgba(38,35,47,0.8)'
        g.fillText(tags, x0 + 5, H - 6, w - 10)
      }
    })
  }, [lay, media, W, pps, span, bpm, clip, src])

  // ---------- drawing: source ----------
  useEffect(() => {
    const c = srcCanvas.current
    if (!c || !media || !src) return
    const dpr = window.devicePixelRatio || 1
    const w = width
    c.width = w * dpr
    c.height = SH * dpr
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, w, SH)
    const d = media.buffer.getChannelData(0)
    const sr = media.buffer.sampleRate
    // used parts, colored like their pieces
    const selIds = new Set(lay.filter((x) => !!sel && x.at + x.dur / 2 >= sel.a && x.at + x.dur / 2 <= sel.b).map((x) => x.id))
    lay.forEach((s) => {
      const x0 = s.from * spx
      const x1 = s.to * spx
      g.globalAlpha = selIds.has(s.id) ? 0.28 : 0.1
      g.fillStyle = s.color ?? COL
      g.fillRect(x0, 0, x1 - x0, SH)
      g.globalAlpha = s.mute ? 0.35 : 0.9
      g.fillRect(x0, 0, x1 - x0, 3)
    })
    g.globalAlpha = 1
    // waveform
    const mid = SH / 2 + 2
    const amp = SH / 2 - 6
    g.fillStyle = 'rgba(38,35,47,0.42)'
    for (let x = 0; x < w; x++) {
      const [lo, hi] = peak(d, sr, src.songAt(x / spx), src.songAt((x + 1) / spx))
      g.fillRect(x, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp))
    }
    // hits
    g.fillStyle = 'rgba(38,35,47,0.35)'
    for (const t of hits) g.fillRect(Math.round(t * spx), SH - 6, 1, 6)
    // piece numbers at their starts
    g.font = '600 9px Inter, system-ui'
    lay.forEach((s, n) => {
      const x = (s.reverse ? s.to : s.from) * spx
      g.fillStyle = s.color ?? COL
      g.fillText(String(n + 1), Math.min(w - 10, x + 2), 13)
    })
  }, [media, src, lay, width, spx, hits, sel])

  // ---------- helpers ----------
  const edges = useMemo(() => [...lay.map((s) => s.at), total], [lay, total])
  const gridStep = snap > 0 ? beatsToSeconds(snap, bpm) : 0
  function timeAt(clientX: number, free = false) {
    const r = seqEl.current!.getBoundingClientRect()
    let t = Math.max(0, Math.min(total, (clientX - r.left) / pps))
    if (free) return t
    // piece edges pull within 6 px, then the grid
    const near = edges.find((e) => Math.abs(e - t) * pps < 6)
    if (near !== undefined) return near
    if (gridStep) t = Math.min(total, Math.round(t / gridStep) * gridStep)
    return t
  }
  function srcTimeAt(clientX: number, free = false) {
    if (!src) return 0
    const r = srcEl.current!.getBoundingClientRect()
    const t = Math.max(0, Math.min(src.len, (clientX - r.left) / spx))
    if (free) return t
    // hits and the edges of used parts pull within 7 px
    const marks = [0, src.len, ...hits, ...lay.flatMap((s) => [s.from, s.to])]
    let best = t
    let bd = 7 / spx
    for (const m of marks) {
      const dd = Math.abs(m - t)
      if (dd < bd) {
        bd = dd
        best = m
      }
    }
    return best
  }
  const sliceAt = (t: number) => lay.find((s) => t >= s.at && t < s.at + s.dur) ?? lay[lay.length - 1]
  function layoutNow() {
    const s = useStore.getState()
    const a = currentArrangement(s)
    const c = a.clips.find((x) => x.id === clipId)
    return c ? layout(s.project, a, c) : []
  }
  function selectIds(ids: Id[]) {
    const l = layoutNow().filter((x) => ids.includes(x.id))
    if (!l.length) return setSel(null)
    setSel({ a: l[0].at, b: l[l.length - 1].at + l[l.length - 1].dur })
  }
  /** Do something to the selected part (it becomes its own pieces first). */
  function onSel(fn: Parameters<typeof editRange>[3]) {
    if (!sel) return
    selectIds(editRange(clipId, sel.a, sel.b, fn))
  }
  const inside = (x: Laid) => !!sel && x.at + x.dur / 2 >= sel.a && x.at + x.dur / 2 <= sel.b
  const selected = lay.filter(inside)

  // ---------- listening ----------
  const players = useRef<Tone.Player[]>([])
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const raf = useRef(0)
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
    if (srcHead.current) srcHead.current.style.display = 'none'
    setPlaying(false)
  }
  /** Play a clip's pieces from…to (played seconds). With slices given, those instead (source preview). */
  async function run(from: number, to: number, again: boolean, only?: ChopSlice[]) {
    stopPreview()
    const s = useStore.getState()
    const a = currentArrangement(s)
    const c0 = a.clips.find((x) => x.id === clipId)
    const m = rp && s.media[rp.song.id]
    if (!c0?.chop || !m || to - from < 0.01) return
    const c: Clip = { ...c0, start: 0, offset: 0, length: 1e6, chop: only ? { ...c0.chop, slices: only } : c0.chop }
    const L = layout(s.project, a, c)
    to = Math.min(to, totalOf(L))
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
      if (head.current && !only) {
        head.current.style.display = t >= from ? 'block' : 'none'
        head.current.style.transform = `translateX(${t * pps}px)`
      }
      const p = L.find((x) => t >= x.at && t < x.at + x.dur)
      if (srcHead.current && p) {
        const sp = p.reverse ? p.to - (t - p.at) / p.lf : p.from + (t - p.at) / p.lf
        srcHead.current.style.display = 'block'
        srcHead.current.style.transform = `translateX(${sp * spx}px)`
      }
      raf.current = requestAnimationFrame(tick)
    }
    tick()
    timers.current.push(setTimeout(() => (again ? run(from, to, true, only) : stopPreview()), (to - from + 0.05) * 1000))
  }
  const play = (from: number, to = total, again = loop) => run(from, to, again)
  const playSource = (a: number, b: number) => b - a > 0.01 && run(0, 1e6, false, [{ id: 'preview', from: a, to: b }])
  const togglePlay = () =>
    playing ? stopPreview() : sel && sel.b - sel.a > 0.01 ? play(sel.a, sel.b) : play(cursor >= total - 0.01 ? 0 : cursor)

  useEffect(() => () => stopPreview(), []) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- mouse: sequence ----------
  function onDown(e: React.PointerEvent) {
    if (e.button !== 0 || !lay.length) return
    e.preventDefault()
    const t = timeAt(e.clientX, e.altKey)
    const x0 = e.clientX
    const onSelected = sel && t >= sel.a && t <= sel.b && sel.b - sel.a > 0.005 && !e.shiftKey
    if (onSelected) {
      // Drag the selected part somewhere else.
      let ids: Id[] | null = null
      let idx: number | undefined
      const move = (ev: PointerEvent) => {
        if (Math.abs(ev.clientX - x0) < 5) return
        if (!ids) ids = editRange(clipId, sel.a, sel.b, (p) => ({ slices: [...p.before, ...p.inside, ...p.after] }))
        const tt = timeAt(ev.clientX, true)
        const rest = layoutNow().filter((x) => !ids!.includes(x.id))
        idx = rest.findIndex((x) => tt < x.at + x.dur / 2)
        if (idx < 0) idx = rest.length
        setDrop(idx < rest.length ? rest[idx].at : rest.length ? rest[rest.length - 1].at + rest[rest.length - 1].dur : 0)
      }
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        setDrop(null)
        if (ids && idx !== undefined) {
          moveSlices(clipId, ids, idx)
          selectIds(ids)
        } else if (Math.abs(ev.clientX - x0) < 5) clickAt(t)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      return
    }
    const start = e.shiftKey && sel ? (Math.abs(t - sel.a) < Math.abs(t - sel.b) ? sel.b : sel.a) : t
    const move = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - x0) < 4 && !e.shiftKey) return
      const tt = timeAt(ev.clientX, ev.altKey)
      setSel({ a: Math.min(start, tt), b: Math.max(start, tt) })
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (Math.abs(ev.clientX - x0) < 4 && !e.shiftKey) clickAt(t)
      else setCursor(Math.min(start, timeAt(ev.clientX, ev.altKey)))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  /** A click picks the piece under it and plays it. */
  function clickAt(t: number) {
    setCursor(t)
    const s = sliceAt(t)
    if (!s) return
    setSel({ a: s.at, b: s.at + s.dur })
    play(s.at, s.at + s.dur, false)
  }
  /** Drag the edge before piece i: moves the cut, or trims. */
  function onEdgeDown(e: React.PointerEvent, i: number) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const c = currentArrangement(useStore.getState()).clips.find((x) => x.id === clipId)
    if (!c?.chop) return
    stopPreview()
    const base = c.chop.slices
    const at0 = edges[i]
    const x0 = e.clientX
    const key = `chop-edge-${clipId}-${Date.now()}`
    const scale = pps
    setHold(total)
    setSel(null)
    const move = (ev: PointerEvent) => {
      let target = at0 + (ev.clientX - x0) / scale
      if (gridStep && !ev.altKey) target = Math.round(target / gridStep) * gridStep
      moveEdge(clipId, base, i, target - at0, key)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      useStore.getState().endGesture()
      setHold(null)
      // listen to the piece that just changed
      const l = layoutNow()
      const p = l[Math.min(l.length - 1, Math.max(0, i === l.length ? i - 1 : i))]
      if (p) play(p.at, p.at + p.dur, false)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // ---------- mouse: source ----------
  function addSource(a: number, b: number, at: number) {
    if (b - a < 0.01) return
    selectIds(insertSlices(clipId, at, [{ id: '', from: a, to: b }]))
  }
  function onSrcDown(e: React.PointerEvent) {
    if (e.button !== 0 || !src) return
    e.preventDefault()
    const t = srcTimeAt(e.clientX, e.altKey)
    const x0 = e.clientX
    if (srcSel && t >= srcSel.a && t <= srcSel.b && srcSel.b - srcSel.a > 0.01 && !e.shiftKey) {
      // Drag the picked part down into the sequence.
      let at: number | null = null
      const move = (ev: PointerEvent) => {
        const r = seqEl.current?.getBoundingClientRect()
        const sc = scroller.current?.getBoundingClientRect()
        if (!r || !sc || ev.clientY < sc.top || ev.clientY > sc.bottom) {
          at = null
          return setDrop(null)
        }
        const tt = Math.max(0, Math.min(total, (ev.clientX - r.left) / pps))
        at = edges.reduce((best, x) => (Math.abs(x - tt) < Math.abs(best - tt) ? x : best), total)
        setDrop(at)
      }
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        setDrop(null)
        if (at !== null) addSource(srcSel.a, srcSel.b, at)
        else if (Math.abs(ev.clientX - x0) < 4) playSource(srcSel.a, srcSel.b)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      return
    }
    const start = e.shiftKey && srcSel ? (Math.abs(t - srcSel.a) < Math.abs(t - srcSel.b) ? srcSel.b : srcSel.a) : t
    let moved = false
    const move = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - x0) < 4 && !e.shiftKey) return
      moved = true
      const tt = srcTimeAt(ev.clientX, ev.altKey)
      setSrcSel({ a: Math.min(start, tt), b: Math.max(start, tt) })
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (moved) {
        const tt = srcTimeAt(ev.clientX, ev.altKey)
        playSource(Math.min(start, tt), Math.max(start, tt))
      } else {
        // a click picks from here to the next hit
        const next = [...hits, src.len].find((h) => h > t + 0.02) ?? src.len
        setSrcSel({ a: t, b: next })
        playSource(t, next)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // wheel: Ctrl zooms, otherwise scrolls sideways
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault()
        const r = el.getBoundingClientRect()
        const fx = (e.clientX - r.left + el.scrollLeft) / (el.scrollWidth || 1)
        setZoom((z) => {
          const nz = Math.max(1, Math.min(40, z * (e.deltaY < 0 ? 1.25 : 0.8)))
          requestAnimationFrame(() => (el.scrollLeft = fx * el.scrollWidth - (e.clientX - r.left)))
          return nz
        })
      } else if (zoom > 1 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault()
        el.scrollLeft += e.deltaY
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoom])

  // ---------- actions ----------
  const range = () => (sel && sel.b - sel.a > 0.005 ? sel : { a: 0, b: total })
  const act = {
    cut: () => sel && (sel.b - sel.a < 0.005 ? splitAtTime(clipId, sel.a) : onSel((p) => ({ slices: [...p.before, ...p.inside, ...p.after] }))),
    join: () => selected.length > 1 && selectIds(joinSlices(clipId, selected.map((x) => x.id))),
    del: () => {
      onSel((p) => ({ slices: [...p.before, ...p.after], select: [] }))
      setCursor(sel?.a ?? 0)
    },
    mute: () => {
      const all = selected.length > 0 && selected.every((x) => x.mute)
      onSel((p) => ({ slices: [...p.before, ...p.inside.map((x) => ({ ...x, mute: !all || undefined })), ...p.after] }))
    },
    dup: () =>
      onSel((p) => {
        const copies = p.inside.map((x) => ({ ...x, id: Math.random().toString(36).slice(2, 10) }))
        return { slices: [...p.before, ...p.inside, ...copies, ...p.after], select: copies.map((x) => x.id) }
      }),
    copy: () => {
      if (!sel) return
      selectIds(
        editRange(clipId, sel.a, sel.b, (p) => {
          clipboard = p.inside
          return { slices: [...p.before, ...p.inside, ...p.after] }
        }),
      )
    },
    paste: () => clipboard.length && selectIds(insertSlices(clipId, sel ? sel.b : cursor, clipboard)),
    reverse: () => onSel((p) => ({ slices: [...p.before, ...p.inside.map((x) => ({ ...x, reverse: !x.reverse || undefined })), ...p.after] })),
    pitch: (d: number) => onSel((p) => ({ slices: [...p.before, ...p.inside.map((x) => ({ ...x, pitch: Math.max(-24, Math.min(24, (x.pitch ?? 0) + d)) || undefined })), ...p.after] })),
    gain: (d: number) => onSel((p) => ({ slices: [...p.before, ...p.inside.map((x) => ({ ...x, gain: Math.max(-30, Math.min(12, (x.gain ?? 0) + d)) || undefined })), ...p.after] })),
    color: (c: string | undefined) => onSel((p) => ({ slices: [...p.before, ...p.inside.map((x) => ({ ...x, color: c })), ...p.after] })),
    all: () => setSel({ a: 0, b: total }),
    /** Slice the selection (or everything) by hits, by the grid, or into equal parts. */
    slice: (how: string) => {
      const { a, b } = range()
      const times: number[] = []
      if (how.startsWith('g')) {
        const step = beatsToSeconds(+how.slice(1), bpm)
        for (let t = Math.ceil((a + 1e-4) / step) * step; t < b - 1e-4; t += step) times.push(t)
      } else if (how.startsWith('n')) {
        const n = +how.slice(1)
        for (let k = 1; k < n; k++) times.push(a + ((b - a) * k) / n)
      } else if (how === 'hits' && media && clip && src) {
        for (const p of lay) {
          const lo = Math.max(a, p.at)
          const hi = Math.min(b, p.at + p.dur)
          if (hi - lo < 0.05) continue
          const cut = sliceCut(project, arr, clip, p)
          if (!cut) continue
          for (const st of detectHits(media.buffer, cut.start, cut.end, 0.6)) {
            const s = src.rev ? src.len - (st - src.cut.start) : st - src.cut.start
            const t = p.reverse ? p.at + (p.to - s) * p.lf : p.at + (s - p.from) * p.lf
            if (t > lo + 0.02 && t < hi - 0.02) times.push(t)
          }
        }
      }
      // no slivers: skip cuts too close to another cut
      const kept: number[] = []
      for (const t of times.sort((x, y) => x - y)) {
        if (edges.some((e) => Math.abs(e - t) < 0.05) || (kept.length && t - kept[kept.length - 1] < 0.05)) continue
        kept.push(t)
      }
      splitTimes(clipId, kept)
      if (!sel) setSel({ a, b })
    },
    /** ← / →: the previous / next piece (Shift: grow the selection by one piece). */
    step: (dir: number, grow: boolean) => {
      if (!lay.length) return
      const a = sel?.a ?? cursor
      const b = sel?.b ?? cursor
      if (grow && sel) {
        const nb = dir > 0 ? edges.find((x) => x > b + 1e-4) : [...edges].reverse().find((x) => x < b - 1e-4 && x > a + 1e-4)
        if (nb !== undefined) setSel({ a, b: nb })
        return
      }
      const i = lay.findIndex((x) => x.at >= a - 1e-4)
      const cur = i < 0 ? lay.length : i
      const next = lay[Math.max(0, Math.min(lay.length - 1, sel ? cur + dir : dir > 0 ? cur : cur - 1))]
      setSel({ a: next.at, b: next.at + next.dur })
      setCursor(next.at)
      play(next.at, next.at + next.dur, false)
    },
    /** 1…9: play piece n. */
    pick: (n: number) => {
      const p = lay[n]
      if (!p) return
      setSel({ a: p.at, b: p.at + p.dur })
      setCursor(p.at)
      play(p.at, p.at + p.dur, false)
    },
    add: () => srcSel && addSource(srcSel.a, srcSel.b, sel ? sel.b : total),
    loop: () => setLoop((v) => !v),
  }

  // keys (they don't reach the rest of the app while the window is open)
  const actRef = useRef(act)
  actRef.current = act
  const playRef = useRef(togglePlay)
  playRef.current = togglePlay
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return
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
      else if (!ctrl && e.key === 'ArrowRight') a.step(1, e.shiftKey)
      else if (!ctrl && e.key === 'ArrowLeft') a.step(-1, e.shiftKey)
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
  const pitchV = selected.length ? (selected[0].pitch ?? 0) : 0
  const gainV = selected.length ? (selected[0].gain ?? 0) : 0
  const has = !!sel && sel.b - sel.a > 0.005
  const bars = secondsToBeats(total, bpm) / 4

  return (
    <div className="chop-back" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="chop-win" role="dialog" aria-label="Chop">
        <header className="chop-head">
          <b>{clipLabel(project, clip)}</b>
          <span className="chop-meta mono" title="Pieces · length">
            {lay.length} · {bars >= 1 ? `${+bars.toFixed(2)} bars` : `${+(bars * 4).toFixed(2)} beats`} · {total.toFixed(2)} s
          </span>
          <div className="spacer" />
          <button className="btn ghost small" onClick={() => (stopPreview(), resetChop(clipId), close())} title="Throw the chop away: the clip plays like before">
            Reset
          </button>
          <button className="btn small" onClick={close} title="Done (Esc)">
            Done
          </button>
        </header>

        <div className="chop-bar">
          <div className="chop-group">
            <button className="btn icon chop-play" onClick={togglePlay} aria-label={playing ? 'Stop' : 'Play'} title={playing ? 'Stop (Space)' : 'Play from the cursor, or the selection (Space)'}>
              {playing ? <StopIcon /> : <PlayIcon />}
            </button>
            <button className={`btn ghost small ${loop ? 'on' : ''}`} onClick={() => setLoop(!loop)} title="Loop (L)" aria-label="Loop">
              <LoopIcon />
            </button>
          </div>
          <div className="chop-group">
            <label className="chop-field" title="Snap to the grid (hold Alt for none)">
              <GridIcon />
              <select value={snap} onChange={(e) => setSnap(+e.target.value)}>
                {SNAPS.map(([n, v]) => (
                  <option key={n} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="chop-field" title={has ? 'Slice the selection' : 'Slice everything'}>
              <SliceIcon />
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value) act.slice(e.target.value)
                  e.target.value = ''
                }}
              >
                <option value="" disabled>
                  Slice
                </option>
                {SLICES.map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="spacer" />
          <div className="chop-group">
            <button className="btn ghost small" onClick={() => setZoom((z) => Math.max(1, z / 1.5))} title="Zoom out (Ctrl+wheel)" aria-label="Zoom out">
              −
            </button>
            <button className="btn ghost small" onClick={() => setZoom(1)} title="Fit" aria-label="Fit" disabled={zoom === 1}>
              <FitIcon />
            </button>
            <button className="btn ghost small" onClick={() => setZoom((z) => Math.min(40, z * 1.5))} title="Zoom in (Ctrl+wheel)" aria-label="Zoom in">
              +
            </button>
          </div>
        </div>

        <div className="chop-lanes">
          <div className="chop-src" ref={srcEl} style={{ height: SH }} onPointerDown={onSrcDown} title="Source: pick a part, drag it into the pieces below (Enter adds it)">
            <canvas ref={srcCanvas} style={{ width, height: SH }} />
            {srcSel && src && <div className="chop-srcsel" style={{ left: srcSel.a * spx, width: Math.max(1, (srcSel.b - srcSel.a) * spx) }} />}
            <div className="chop-head-line" ref={srcHead} />
          </div>
          <div className="chop-scroll" ref={scroller}>
            <div className="chop-track" ref={seqEl} style={{ width: W, height: H }} onPointerDown={onDown} onDoubleClick={(e) => splitAtTime(clipId, timeAt(e.clientX, e.altKey))}>
              <canvas ref={canvas} style={{ width: W, height: H }} />
              {sel && <div className="chop-sel" style={{ left: sel.a * pps, width: Math.max(1, (sel.b - sel.a) * pps) }} />}
              <div className="chop-cursor" style={{ left: cursor * pps }} />
              {edges.map((t, i) => (
                <div key={i} className={`chop-edge ${i === 0 ? 'first' : i === edges.length - 1 ? 'last' : ''}`} style={{ left: t * pps }} onPointerDown={(e) => onEdgeDown(e, i)} onDoubleClick={(e) => e.stopPropagation()} title="Drag to move the cut (Alt: no snap)" />
              ))}
              {drop !== null && <div className="chop-drop" style={{ left: drop * pps }} />}
              <div className="chop-head-line" ref={head} />
            </div>
          </div>
        </div>

        <div className="chop-actions">
          <div className="chop-group">
            <button className="btn ghost small" disabled={!srcSel} onClick={act.add} title="Add the picked source part after the selection (Enter)">
              ＋ Add
            </button>
            <button className="btn ghost small" disabled={!sel} onClick={act.cut} title="Cut the selection out as its own piece; double-click to cut at a spot (S)">
              ✂ Cut
            </button>
            <button className="btn ghost small" disabled={selected.length < 2} onClick={act.join} title="Join pieces that follow each other (J)">
              Join
            </button>
            <button className="btn ghost small" disabled={!has} onClick={act.dup} title="Repeat it right after (Ctrl+D)">
              Repeat
            </button>
            <button className="btn ghost small" disabled={!has} onClick={act.copy} title="Copy (Ctrl+C)">
              Copy
            </button>
            <button className="btn ghost small" disabled={!clipboard.length} onClick={act.paste} title="Paste after the selection or at the cursor (Ctrl+V)">
              Paste
            </button>
            <button className="btn ghost small" disabled={!has} onClick={act.del} title="Delete: the rest moves up (Del)">
              Delete
            </button>
          </div>
          <div className="chop-group">
            <button className={`btn ghost small ${selected.length && selected.every((x) => x.mute) ? 'on' : ''}`} disabled={!has} onClick={act.mute} title="Mute: silent, keeps its place (M)">
              Mute
            </button>
            <button className={`btn ghost small ${selected.length && selected.every((x) => x.reverse) ? 'on' : ''}`} disabled={!has} onClick={act.reverse} title="Backwards (R)">
              ◀ Reverse
            </button>
            <span className="chop-step" title="Pitch in semitones (− / +)">
              <button className="btn ghost small" disabled={!has} onClick={() => act.pitch(-1)} aria-label="Pitch down">
                −
              </button>
              <span className="mono">{fmtSigned(pitchV, 'st')}</span>
              <button className="btn ghost small" disabled={!has} onClick={() => act.pitch(1)} aria-label="Pitch up">
                +
              </button>
            </span>
            <span className="chop-step" title="Volume in dB">
              <button className="btn ghost small" disabled={!has} onClick={() => act.gain(-1)} aria-label="Quieter">
                −
              </button>
              <span className="mono">{fmtSigned(gainV, 'dB')}</span>
              <button className="btn ghost small" disabled={!has} onClick={() => act.gain(1)} aria-label="Louder">
                +
              </button>
            </span>
          </div>
          <div className="chop-group chop-colors" title="Color">
            <button className="swatch-btn none" disabled={!has} onClick={() => act.color(undefined)} aria-label="No color" />
            {PAD_COLORS.slice(0, 8).map((c) => (
              <button key={c} className="swatch-btn" disabled={!has} style={{ background: c }} onClick={() => act.color(c)} aria-label="Color" />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

const LoopIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 7V6a2 2 0 0 1 2-2h7l-2-2M13 9v1a2 2 0 0 1-2 2H4l2 2" />
  </svg>
)
const GridIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M2 2v12M6 2v12M10 2v12M14 2v12" />
  </svg>
)
const SliceIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="M5 1v14M11 1v14M1 8h2M7 8h2M13 8h2" />
  </svg>
)
const FitIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M1 8h14M4 5 1 8l3 3M12 5l3 3-3 3" />
  </svg>
)
