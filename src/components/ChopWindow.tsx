import { useEffect, useMemo, useRef, useState } from 'react'
import * as Tone from 'tone'
import { PAD_COLORS, currentArrangement, useArrangement, useStore, type ChopSlice, type Id } from '../store'
import {
  chopEvents,
  copyOf,
  cutPieces,
  deletePieces,
  duplicatePieces,
  joinSlices,
  layout,
  movePieces,
  pastePieces,
  resetChop,
  setSlices,
  sliceCut,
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
import { PlayIcon, StopIcon } from './Waveform'
import './ChopWindow.css'

/**
 * Chop a playlist clip: its pieces sit freely on a beat grid. Drag them anywhere, trim their
 * edges, cut them with the cut tool, slice them by hits or the grid. Only this clip changes;
 * the pad stays as it is.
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
  ['g1', 'Every beat'],
  ['g0.5', 'Every 1/2 beat'],
  ['g0.25', 'Every 1/4 beat'],
  ['n2', '2 equal'],
  ['n4', '4 equal'],
  ['n8', '8 equal'],
]
const RH = 20 // ruler
const PH = 200 // pieces
const H = RH + PH
const TOP = RH + 6
const COL = '#7c6cdc'
let clipboard: Copied = []

type Tool = 'move' | 'cut'
type Zone = 'start' | 'end' | 'head' | 'body'

export function ChopWindow() {
  const clipId = useStore((s) => s.chopClip)
  if (!clipId) return null
  return <ChopEditor key={clipId} clipId={clipId} />
}

/** Lowest, highest and RMS of every sample between two song times (zoomed past single samples: the value there). */
function peak(d: Float32Array, sr: number, t0: number, t1: number): [number, number, number] {
  const a = Math.min(t0, t1) * sr
  const b = Math.max(t0, t1) * sr
  if (b - a < 2) {
    const i = Math.max(0, Math.min(d.length - 2, Math.floor(a)))
    const v = d[i] + (d[i + 1] - d[i]) * (a - i)
    return [v, v, Math.abs(v)]
  }
  const i0 = Math.max(0, Math.floor(a))
  const i1 = Math.min(d.length, Math.ceil(b))
  let lo = Infinity
  let hi = -Infinity
  let sq = 0
  for (let i = i0; i < i1; i++) {
    const v = d[i]
    if (v < lo) lo = v
    if (v > hi) hi = v
    sq += v * v
  }
  if (i1 <= i0) return [0, 0, 0]
  return [lo, hi, Math.sqrt(sq / (i1 - i0))]
}

const fmtSigned = (v: number, unit: string) => `${v > 0 ? '+' : ''}${v} ${unit}`

function ChopEditor({ clipId }: { clipId: Id }) {
  const project = useStore((s) => s.project)
  const arr = useArrangement()
  const clip = arr.clips.find((c) => c.id === clipId)
  const rp = clip ? resolvePad(project, clip.songId, clip.pad) : null
  const media = useStore((s) => (rp ? s.media[rp.song.id] : undefined))
  const lay = useMemo(() => (clip ? layout(project, arr, clip) : []), [project, arr, clip])
  const byTime = useMemo(() => [...lay].sort((a, b) => a.at - b.at), [lay])
  const src = useMemo(() => (clip ? sourceOf(project, arr, clip) : null), [project, arr, clip])
  const total = totalOf(lay)
  const bpm = project.bpm
  const spb = 60 / bpm

  const [tool, setTool] = useState<Tool>('move')
  const [snap, setSnap] = useState(0.25)
  const [zoom, setZoom] = useState(1)
  const [sel, setSel] = useState<Id[]>([])
  const [cursor, setCursor] = useState(0)
  const [loop, setLoop] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [band, setBand] = useState<{ a: number; b: number } | null>(null)
  const [range, setRange] = useState<{ a: number; b: number } | null>(null) // dragged across the wave, ready to cut
  const [hover, setHover] = useState<{ t: number; cur: string; cut: boolean }>({ t: 0, cur: 'default', cut: false })
  const [fit, setFit] = useState<number | null>(null) // beats that fit the view at zoom 1
  const [width, setWidth] = useState(1000)
  const [scrollX, setScrollX] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const head = useRef<HTMLDivElement>(null)

  // Scale: fixed when the window opens, so nothing jumps while you edit.
  useEffect(() => {
    if (fit === null && total > 0) setFit(Math.max(16, Math.ceil(secondsToBeats(total, bpm) / 4) * 4 + 4))
  }, [fit, total, bpm])
  const ppb = (width / (fit ?? 16)) * zoom // pixels per beat
  const pps = ppb / spb // pixels per second
  const endBeats = secondsToBeats(total, bpm)
  const W = Math.min(5e6, Math.max(width, Math.ceil((Math.ceil(endBeats / 4) * 4 + 8) * ppb)))
  const viewEnd = W / pps

  const close = () => {
    stopPreview()
    useStore.getState().set({ chopClip: null })
  }

  // Where sounds start in the source (source seconds): cuts snap to them.
  const srcKey = src ? `${src.len}|${src.rev}|${src.cut.start}|${src.song.id}` : ''
  const hitsSrc = useMemo(() => {
    if (!media || !src || src.len < 0.05) return [] as number[]
    try {
      const a = Math.min(src.songAt(0), src.songAt(src.len))
      return allHits(media.buffer, a, a + src.len)
        .map((t) => (src.rev ? src.len - (t - a) : t - a))
        .sort((x, y) => x - y)
    } catch {
      return []
    }
  }, [media, srcKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const wave = useMemo(() => (media ? mono(media.buffer) : null), [media])
  /** A piece's hits, in played seconds. */
  const hitsOf = (p: Laid) =>
    hitsSrc.filter((h) => h > p.from + 0.005 && h < p.to - 0.005).map((h) => (p.reverse ? p.at + (p.to - h) * p.lf : p.at + (h - p.from) * p.lf))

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

  // Pieces that no longer exist drop out of the selection.
  useEffect(() => {
    if (sel.some((id) => !lay.find((x) => x.id === id))) setSel((s) => s.filter((id) => lay.find((x) => x.id === id)))
  }, [lay, sel])

  // ---------- drawing ----------
  useEffect(() => {
    const c = canvas.current
    if (!c || !media || !clip || !src || !wave) return
    const dpr = window.devicePixelRatio || 1
    const vw = width
    const ox = scrollX
    c.width = vw * dpr
    c.height = H * dpr
    const g = c.getContext('2d')!
    // only what is on screen is drawn, so zooming in deep stays fast
    g.setTransform(dpr, 0, 0, dpr, -ox * dpr, 0)
    g.clearRect(ox, 0, vw, H)
    const d = wave
    const sr = media.buffer.sampleRate
    const vx0 = ox
    const vx1 = ox + vw

    // ruler and grid
    g.fillStyle = 'rgba(38,35,47,0.045)'
    g.fillRect(vx0, 0, vw, RH)
    const sub = snap > 0 && snap < 1 && ppb * snap >= 8 ? snap : 0
    g.font = '10px Inter, system-ui'
    const k1 = Math.ceil(vx1 / ppb)
    for (let k = Math.max(0, Math.floor(vx0 / ppb) - 1); k <= k1; k++) {
      const x = Math.round(k * ppb) + 0.5
      const bar = k % 4 === 0
      if (sub) {
        g.fillStyle = 'rgba(38,35,47,0.04)'
        for (let q = sub; q < 1 - 1e-6; q += sub) g.fillRect(Math.round((k + q) * ppb), RH, 1, PH)
      }
      if (!bar && ppb < 6) continue
      g.fillStyle = bar ? 'rgba(38,35,47,0.2)' : 'rgba(38,35,47,0.08)'
      g.fillRect(x - 0.5, RH, 1, PH)
      g.fillStyle = bar ? 'rgba(38,35,47,0.45)' : 'rgba(38,35,47,0.2)'
      g.fillRect(x - 0.5, bar ? 3 : 12, 1, bar ? RH - 3 : RH - 12)
      if (bar && ppb * 4 > 24) {
        g.fillStyle = 'rgba(38,35,47,0.75)'
        g.fillText(String(k / 4 + 1), x + 3, 12)
      }
    }
    g.fillStyle = 'rgba(38,35,47,0.12)'
    g.fillRect(vx0, RH - 1, vw, 1)
    // past the end: a little darker
    g.fillStyle = 'rgba(38,35,47,0.035)'
    g.fillRect(Math.max(vx0, total * pps), RH, Math.max(0, vx1 - Math.max(vx0, total * pps)), PH)

    for (const s of lay) {
      const x0 = s.at * pps
      const w = Math.max(2, s.dur * pps)
      if (x0 > vx1 || x0 + w < vx0) continue
      const col = s.color ?? COL
      const on = sel.includes(s.id)
      const y0 = TOP
      const h = PH - 12
      // body
      g.globalAlpha = s.mute ? 0.12 : on ? 0.32 : 0.2
      g.fillStyle = col
      g.beginPath()
      g.roundRect(x0, y0, w, h, 4)
      g.fill()
      // header
      g.globalAlpha = s.mute ? 0.35 : 1
      g.beginPath()
      g.roundRect(x0, y0, w, 15, [4, 4, 0, 0])
      g.fill()
      // waveform: source time runs from→to, or to→from when reversed
      const ink = s.color ? 'rgba(38,35,47,0.62)' : on ? '#3d3170' : '#5a4cb8'
      const mid = y0 + 15 + (h - 15) / 2
      const amp = (h - 15) / 2 - 4
      const len = s.to - s.from
      let pLo = 0
      let pHi = 0
      for (let x = Math.max(Math.floor(x0), Math.floor(vx0)); x < Math.min(x0 + w, vx1); x++) {
        const f0 = Math.max(0, (x - x0) / w)
        const f1 = Math.min(1, (x + 1 - x0) / w)
        const s0 = s.reverse ? s.to - f1 * len : s.from + f0 * len
        const s1 = s.reverse ? s.to - f0 * len : s.from + f1 * len
        const [lo, hi, rms] = peak(d, sr, src.songAt(s0), src.songAt(s1))
        // join with the column before, so a zoomed-in wave is one line
        const top = x > x0 ? Math.max(hi, pLo) : hi
        const bot = x > x0 ? Math.min(lo, pHi) : lo
        pLo = lo
        pHi = hi
        g.globalAlpha = s.mute ? 0.2 : 0.55
        g.fillStyle = ink
        g.fillRect(x, mid - top * amp, 1, Math.max(1, (top - bot) * amp))
        if (rms > 0.002 && hi - lo > 0.02 && Math.abs(src.songAt(s1) - src.songAt(s0)) * sr >= 8) {
          g.globalAlpha = s.mute ? 0.3 : 0.95
          g.fillRect(x, mid - rms * amp, 1, Math.max(1, 2 * rms * amp))
        }
      }
      g.globalAlpha = 1
      // hits: little marks at the bottom (lines in the cut tool)
      for (const t of hitsOf(s)) {
        const hx = Math.round(t * pps) + 0.5
        if (hx < vx0 || hx > vx1) continue
        if (tool === 'cut') {
          g.fillStyle = 'rgba(212,84,74,0.28)'
          g.fillRect(hx - 0.5, y0 + 15, 1, h - 15)
        }
        g.fillStyle = 'rgba(38,35,47,0.6)'
        g.beginPath()
        g.moveTo(hx, y0 + h - 7)
        g.lineTo(hx - 3.5, y0 + h - 1)
        g.lineTo(hx + 3.5, y0 + h - 1)
        g.fill()
      }
      // outline
      g.strokeStyle = on ? '#26232f' : 'rgba(38,35,47,0.35)'
      g.lineWidth = on ? 1.5 : 1
      g.beginPath()
      g.roundRect(x0 + 0.5, y0 + 0.5, w - 1, h - 1, 4)
      g.stroke()
      // number and marks in the header
      if (w > 14) {
        g.font = '600 10px Inter, system-ui'
        g.fillStyle = s.color ? 'rgba(38,35,47,0.85)' : '#fff'
        const tags = [String(s.n ?? ''), s.reverse ? '◀' : '', s.pitch ? fmtSigned(s.pitch, 'st') : '', s.gain ? fmtSigned(s.gain, 'dB') : '', s.mute ? 'M' : ''].filter(Boolean).join('  ')
        g.fillText(tags, x0 + 5, y0 + 11, w - 8)
      }
    }
  }, [lay, byTime, media, wave, width, scrollX, ppb, pps, total, snap, clip, src, sel, tool, hitsSrc]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- helpers ----------
  const gridStep = snap > 0 ? snap * spb : 0
  function timeAt(clientX: number) {
    const r = track.current!.getBoundingClientRect()
    return Math.max(0, (clientX - r.left) / pps)
  }
  /** Snap a time: other pieces' edges pull within 7 px, then the grid. */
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
    return Math.max(0, gridStep ? Math.round(t / gridStep) * gridStep : t)
  }
  /**
   * Where a cut in piece p lands: its hits pull within 10 px, then edges and the grid (Alt: free),
   * then the nearest zero crossing so it doesn't click.
   */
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
    if (!media || !src) return t
    const sAt = p.reverse ? p.to - (t - p.at) / p.lf : p.from + (t - p.at) / p.lf
    const z = nearZero(media.buffer, src.songAt(sAt))
    const s2 = src.rev ? src.cut.end - z : z - src.cut.start
    const t2 = p.reverse ? p.at + (p.to - s2) * p.lf : p.at + (s2 - p.from) * p.lf
    return Math.abs(t2 - t) < 0.004 ? t2 : t
  }
  /** Cut piece p at t and listen from the cut. */
  function cutHere(p: Laid, t: number) {
    const ids = cutPieces(clipId, [t], [p.id])
    useStore.getState().endGesture()
    const q = layNow().find((x) => x.id === ids[0])
    if (q) run(q.at, Math.min(q.at + q.dur, q.at + 1.5), false, [q.id])
  }
  /** The top piece under a point, and which part of it. */
  function hit(clientX: number, clientY: number): { p: Laid; zone: Zone } | null {
    const r = track.current!.getBoundingClientRect()
    const y = clientY - r.top
    if (y < TOP || y > TOP + PH - 12) return null
    const x = clientX - r.left
    for (let i = lay.length - 1; i >= 0; i--) {
      const p = lay[i]
      const x0 = p.at * pps
      const x1 = x0 + Math.max(2, p.dur * pps)
      if (x < x0 - 3 || x > x1 + 3) continue
      const edge = Math.min(7, (x1 - x0) / 4)
      return { p, zone: x - x0 < edge ? 'start' : x1 - x < edge ? 'end' : y < TOP + 15 ? 'head' : 'body' }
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
  const targets = () => (sel.length ? sel : lay.map((x) => x.id))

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
    setPlaying(false)
  }
  /** Play from…to (played seconds); again: start over from the top when it ends. */
  async function run(from: number, to: number, again: boolean, only?: Id[]) {
    stopPreview()
    const s = useStore.getState()
    const a = currentArrangement(s)
    const c0 = a.clips.find((x) => x.id === clipId)
    const m = rp && s.media[rp.song.id]
    if (!c0?.chop || !m || to - from < 0.01) return
    const c = { ...c0, start: 0, offset: 0, length: 1e6, chop: only ? { ...c0.chop, slices: c0.chop.slices.filter((x) => only.includes(x.id)) } : c0.chop }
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
      if (head.current) {
        head.current.style.display = 'block'
        head.current.style.transform = `translateX(${t * pps}px)`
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
  const togglePlay = () => (playing ? stopPreview() : playAll())

  useEffect(() => () => stopPreview(), []) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- mouse ----------
  function drag(onMove: (ev: PointerEvent) => void, onUp: (ev: PointerEvent, moved: boolean) => void, x0: number) {
    let moved = false
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return
      moved = true
      // drag near the sides: scroll along
      const sc = scroller.current
      if (sc) {
        const r = sc.getBoundingClientRect()
        if (ev.clientX > r.right - 30) sc.scrollLeft += 14
        else if (ev.clientX < r.left + 30) sc.scrollLeft -= 14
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
    // ruler: put the cursor there (and scrub)
    if (e.clientY - r.top < RH) {
      const at = (ev: { clientX: number; altKey: boolean }) => setCursor(snapT(timeAt(ev.clientX), ev.altKey))
      at(e)
      drag(at, () => playing && playAll(), x0)
      return
    }
    const h = hit(e.clientX, e.clientY)

    // cut tool: a click cuts the piece under it
    if (tool === 'cut') {
      if (!h) return
      cutHere(h.p, cutAt(h.p, t, e.altKey))
      return
    }

    // empty space: drag a box to select, or click to place the cursor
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
    // the wave: drag across it to pick a part (then Cut), a click picks the piece and plays it
    if (zone === 'body') {
      /** Where the range edge lands: the piece under the mouse's hits, the grid, a zero crossing. */
      const at = (cx: number, cy: number, free: boolean) => {
        const tt = timeAt(cx)
        const u = hit(cx, Math.max(r.top + TOP + 16, Math.min(r.top + TOP + PH - 14, cy)))
        return u ? cutAt(u.p, tt, free) : snapT(tt, free)
      }
      const a0 = at(e.clientX, e.clientY, e.altKey)
      drag(
        (ev) => {
          const b0 = at(ev.clientX, ev.clientY, ev.altKey)
          setRange({ a: Math.min(a0, b0), b: Math.max(a0, b0) })
          setSel([])
        },
        (ev, moved) => {
          if (!moved) {
            setRange(null)
            setSel(e.shiftKey ? [...new Set([...sel, p.id])] : [p.id])
            setCursor(a0)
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

    // edges: trim
    if (zone !== 'head') {
      const from = slicesNow()
      const key = `chop-trim-${uid()}`
      const edge0 = zone === 'start' ? p.at : p.at + p.dur
      setSel([p.id])
      drag(
        (ev) => {
          const target = cutAt(p, edge0 + (ev.clientX - x0) / pps, ev.altKey)
          trimPiece(clipId, from, p.id, zone, target - edge0, key)
        },
        (_ev, moved) => {
          const q = layNow().find((x) => x.id === p.id)
          if (moved && q) audition(q)
        },
        x0,
      )
      return
    }

    // top bar: select, then drag to move (Ctrl: move a copy)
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
        const moved = movePieces(clipId, from, ids, secondsToBeats(nt - p.at, bpm), key, copy)
        if (copy) setSel(moved)
      },
      (_ev, moved) => {
        if (!moved) {
          if (!e.shiftKey) setSel([p.id])
          setCursor(p.at)
          audition(p)
        }
      },
      x0,
    )
  }

  function onMoveHover(e: React.PointerEvent) {
    if (e.buttons) return
    const r = track.current!.getBoundingClientRect()
    const t = timeAt(e.clientX)
    if (e.clientY - r.top < RH) return setHover({ t, cur: 'pointer', cut: false })
    const h = hit(e.clientX, e.clientY)
    if (tool === 'cut') return setHover({ t: h ? cutAt(h.p, t, e.altKey) : t, cur: h ? 'none' : 'default', cut: !!h })
    setHover({ t, cur: !h ? 'default' : h.zone === 'head' ? 'grab' : h.zone === 'body' ? 'text' : 'ew-resize', cut: false })
  }

  function onDouble(e: React.MouseEvent) {
    if (tool !== 'move') return
    const h = hit(e.clientX, e.clientY)
    if (!h || h.zone !== 'body') return
    cutHere(h.p, cutAt(h.p, timeAt(e.clientX), e.altKey))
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
          const nppb = (ppb / z) * nz
          requestAnimationFrame(() => (el.scrollLeft = beat * nppb - mx))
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

  /** Zoom by f around the cursor (or the middle when it is off screen). */
  function zoomBy(f: number) {
    const el = scroller.current
    if (!el) return
    const cx = cursor * pps - el.scrollLeft
    const mx = cx >= 0 && cx <= el.clientWidth ? cx : el.clientWidth / 2
    const beat = (mx + el.scrollLeft) / ppb
    setZoom((z) => {
      const nz = Math.max(0.5, Math.min(400, z * f))
      requestAnimationFrame(() => (el.scrollLeft = beat * (ppb / z) * nz - mx))
      return nz
    })
  }

  // ---------- actions ----------
  const act = {
    /** Cut: the dragged part becomes its own piece (with the next number). */
    cut: () => {
      if (!range) return
      const ids = lay.filter((x) => x.at < range.b && x.at + x.dur > range.a).map((x) => x.id)
      cutPieces(clipId, [range.a, range.b], ids)
      useStore.getState().endGesture()
      const inside = layNow().filter((x) => x.at >= range.a - 1e-4 && x.at + x.dur <= range.b + 1e-4)
      setSel(inside.map((x) => x.id))
      setRange(null)
    },
    del: () => {
      if (range) {
        const ids = lay.filter((x) => x.at < range.b && x.at + x.dur > range.a).map((x) => x.id)
        cutPieces(clipId, [range.a, range.b], ids)
        const inside = layNow().filter((x) => x.at >= range.a - 1e-4 && x.at + x.dur <= range.b + 1e-4)
        deletePieces(clipId, inside.map((x) => x.id))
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
    join: () => sel.length > 1 && setSel(joinSlices(clipId, sel)),
    mute: () => {
      const all = selected.length > 0 && selected.every((x) => x.mute)
      setSlices(clipId, sel, () => ({ mute: !all || undefined }))
    },
    reverse: () => setSlices(clipId, sel, (x) => ({ reverse: !x.reverse || undefined })),
    pitch: (d: number) => setSlices(clipId, sel, (x) => ({ pitch: Math.max(-24, Math.min(24, (x.pitch ?? 0) + d)) || undefined })),
    gain: (d: number) => setSlices(clipId, sel, (x) => ({ gain: Math.max(-30, Math.min(12, (x.gain ?? 0) + d)) || undefined })),
    color: (c: string | undefined) => setSlices(clipId, sel, () => ({ color: c })),
    all: () => setSel(lay.map((x) => x.id)),
    /** Slice the selected pieces (or all) by hits, by the grid, or into equal parts. */
    slice: (how: string) => {
      const ids = targets()
      const times: number[] = []
      for (const p of lay.filter((x) => ids.includes(x.id))) {
        const ts: number[] = []
        if (how.startsWith('g')) {
          const step = beatsToSeconds(+how.slice(1), bpm)
          for (let t = Math.ceil((p.at + 1e-4) / step) * step; t < p.at + p.dur; t += step) ts.push(t)
        } else if (how.startsWith('n')) {
          const n = +how.slice(1)
          for (let k = 1; k < n; k++) ts.push(p.at + (p.dur * k) / n)
        } else if (media && clip && src) {
          const cut = sliceCut(project, arr, clip, p)
          if (cut)
            for (const h of detectHits(media.buffer, cut.start, cut.end, 0.6)) {
              const s = src.rev ? src.len - (h - src.cut.start) : h - src.cut.start
              ts.push(p.reverse ? p.at + (p.to - s) * p.lf : p.at + (s - p.from) * p.lf)
            }
        }
        // no slivers
        let last = p.at
        for (const t of ts.sort((a, b) => a - b)) {
          if (t - last < 0.05 || p.at + p.dur - t < 0.05) continue
          times.push(t)
          last = t
        }
      }
      cutPieces(clipId, times, ids)
      useStore.getState().endGesture()
    },
    /** ← / →: the previous / next piece. */
    step: (dir: number) => {
      if (!byTime.length) return
      const i = byTime.findIndex((x) => x.id === sel[sel.length - 1])
      const next = byTime[i < 0 ? (dir > 0 ? 0 : byTime.length - 1) : Math.max(0, Math.min(byTime.length - 1, i + dir))]
      setSel([next.id])
      setCursor(next.at)
      audition(next)
    },
    /** Shift + ← / →: nudge the selected pieces one grid step. */
    nudge: (dir: number) => {
      if (!sel.length) return
      movePieces(clipId, slicesNow(), sel, dir * (snap || 0.0625), `chop-nudge-${clipId}`)
    },
    pick: (n: number) => {
      const p = lay.find((x) => x.n === n + 1)
      if (!p) return
      setSel([p.id])
      setCursor(p.at)
      audition(p)
    },
    loop: () => setLoop((v) => !v),
    tool: (t: Tool) => setTool(t),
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
      else if (ctrl && k === 'd') a.dup()
      else if (ctrl && k === 'c') a.copy()
      else if (ctrl && k === 'v') a.paste()
      else if (ctrl && k === 'a') a.all()
      else if (ctrl && (k === 'z' || k === 'y')) done = false
      else if (!ctrl && e.key === 'ArrowRight') e.shiftKey ? a.nudge(1) : a.step(1)
      else if (!ctrl && e.key === 'ArrowLeft') e.shiftKey ? a.nudge(-1) : a.step(-1)
      else if (!ctrl && /^[1-9]$/.test(e.key)) a.pick(+e.key - 1)
      else if (!ctrl && k === 'c') a.tool('cut')
      else if (!ctrl && k === 'v') a.tool('move')
      else if (!ctrl && k === 'l') a.loop()
      else if (!ctrl && k === 'j') a.join()
      else if (!ctrl && k === 's') a.cut()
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
  const has = sel.length > 0
  const bars = endBeats / 4

  return (
    <div className="chop-back" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="chop-win" role="dialog" aria-label="Chop">
        <header className="chop-head">
          <b>{clipLabel(project, clip)}</b>
          <span className="chop-meta mono" title="Pieces · length">
            {lay.length} · {bars >= 1 ? `${+bars.toFixed(2)} bars` : `${+endBeats.toFixed(2)} beats`}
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
            <button className="btn icon chop-play" onClick={togglePlay} aria-label={playing ? 'Stop' : 'Play'} title={playing ? 'Stop (Space)' : 'Play (Space)'}>
              {playing ? <StopIcon /> : <PlayIcon />}
            </button>
            <button className={`btn ghost small ${loop ? 'on' : ''}`} onClick={() => setLoop(!loop)} title="Loop (L)" aria-label="Loop">
              <LoopIcon />
            </button>
          </div>
          <div className="chop-group chop-tools">
            <button className={`btn ghost small ${tool === 'move' ? 'on' : ''}`} onClick={() => setTool('move')} title="Move: drag pieces, drag their edges to trim, Ctrl+drag to copy (V)" aria-label="Move tool">
              <PointerIcon />
            </button>
            <button className={`btn ghost small ${tool === 'cut' ? 'on' : ''}`} onClick={() => setTool('cut')} title="Cut: click a piece to cut it there (C)" aria-label="Cut tool">
              <ScissorsIcon />
            </button>
          </div>
          <div className="chop-group">
            <label className="chop-field" title="Snap (hold Alt for none)">
              <GridIcon />
              <select value={snap} onChange={(e) => setSnap(+e.target.value)}>
                {SNAPS.map(([n, v]) => (
                  <option key={n} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="chop-field" title={has ? 'Slice the selected pieces' : 'Slice all pieces'}>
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
            <button className="btn ghost small" onClick={() => zoomBy(1 / 1.5)} title="Zoom out (Ctrl+wheel)" aria-label="Zoom out">
              −
            </button>
            <button className="btn ghost small" onClick={() => zoomBy(1.5)} title="Zoom in (Ctrl+wheel)" aria-label="Zoom in">
              +
            </button>
          </div>
        </div>

        <div className="chop-scroll" ref={scroller} onScroll={(e) => setScrollX(e.currentTarget.scrollLeft)}>
          <div
            className="chop-track"
            ref={track}
            style={{ width: W, height: H, cursor: hover.cur }}
            onPointerDown={onDown}
            onPointerMove={onMoveHover}
            onPointerLeave={() => setHover((h) => ({ ...h, cut: false }))}
            onDoubleClick={onDouble}
          >
            <canvas ref={canvas} style={{ position: 'absolute', left: scrollX, top: 0, width, height: H }} />
            {band && <div className="chop-band" style={{ left: band.a * pps, width: (band.b - band.a) * pps }} />}
            <div className="chop-cursor" style={{ left: Math.min(cursor, viewEnd) * pps }} />
            {range && <div className="chop-range" style={{ left: range.a * pps, width: Math.max(1, (range.b - range.a) * pps) }} />}
            {tool === 'cut' && hover.cut && <div className="chop-cutline" style={{ left: hover.t * pps }} />}
            <div className="chop-head-line" ref={head} />
          </div>
        </div>

        <div className="chop-actions">
          <div className="chop-group">
            <button className="btn small chop-cutbtn" disabled={!range} onClick={act.cut} title="Make the dragged part its own piece (S)">
              <ScissorsIcon /> Cut
            </button>
          </div>
          <div className="chop-group">
            <button className="btn ghost small" disabled={!has} onClick={act.dup} title="Repeat right after (Ctrl+D)">
              Repeat
            </button>
            <button className="btn ghost small" disabled={!has} onClick={act.copy} title="Copy (Ctrl+C)">
              Copy
            </button>
            <button className="btn ghost small" disabled={!clipboard.length} onClick={act.paste} title="Paste at the cursor (Ctrl+V)">
              Paste
            </button>
            <button className="btn ghost small" disabled={sel.length < 2} onClick={act.join} title="Join pieces that follow each other (J)">
              Join
            </button>
            <button className="btn ghost small" disabled={!has && !range} onClick={act.del} title="Delete (Del)">
              Delete
            </button>
          </div>
          <div className="chop-group">
            <button className={`btn ghost small ${selected.length && selected.every((x) => x.mute) ? 'on' : ''}`} disabled={!has} onClick={act.mute} title="Mute (M)">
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
const PointerIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
    <path d="M3 1.5v12l3.2-3 2.2 4.8 2-.9-2.2-4.7H13z" />
  </svg>
)
const ScissorsIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <circle cx="4" cy="4" r="2.2" />
    <circle cx="4" cy="12" r="2.2" />
    <path d="M5.8 5.3 14 12.5M5.8 10.7 14 3.5" />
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
