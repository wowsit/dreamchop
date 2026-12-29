import { useEffect, useMemo, useRef, useState } from 'react'
import * as Tone from 'tone'
import { PAD_COLORS, currentArrangement, useArrangement, useStore, type ChopSlice, type Id } from '../store'
import { chopEvents, editRange, insertSlices, layout, moveSlices, resetChop, sliceCut, splitAtTime, startChop, totalOf, type Laid } from '../project/chop'
import { beatsToSeconds, resolvePad } from '../project/sound'
import { renderSound } from '../audio/renderSound'
import { getMaster, wake } from '../audio/engine'
import { stopPlaylist } from '../audio/transport'
import { clipLabel } from './Playlist'
import { PlayIcon, StopIcon } from './Waveform'
import './ChopWindow.css'

/**
 * Chop a playlist clip: cut its sound into pieces, move them around, repeat, mute, reverse, pitch
 * and color them. Only this clip changes; the pad stays as it is.
 */

const SNAPS: [string, number][] = [
  ['Off', 0],
  ['Bar', 4],
  ['Beat', 1],
  ['1/2 beat', 0.5],
  ['1/4 beat', 0.25],
  ['1/8 beat', 0.125],
  ['1/16 beat', 0.0625],
]
const H = 180
let clipboard: ChopSlice[] = []

export function ChopWindow() {
  const clipId = useStore((s) => s.chopClip)
  if (!clipId) return null
  return <ChopEditor key={clipId} clipId={clipId} />
}

function ChopEditor({ clipId }: { clipId: Id }) {
  const project = useStore((s) => s.project)
  const arr = useArrangement()
  const clip = arr.clips.find((c) => c.id === clipId)
  const close = () => {
    stopPreview()
    useStore.getState().set({ chopClip: null })
  }
  const rp = clip ? resolvePad(project, clip.songId, clip.pad) : null
  const media = useStore((s) => (rp ? s.media[rp.song.id] : undefined))
  const lay = useMemo(() => (clip ? layout(project, arr, clip) : []), [project, arr, clip])
  const total = totalOf(lay)
  const [snap, setSnap] = useState(0.25)
  const [zoom, setZoom] = useState(1)
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null)
  const [cursor, setCursor] = useState(0)
  const [loop, setLoop] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [drop, setDrop] = useState<number | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  const W = Math.min(16000, Math.round(width * zoom))
  const pps = total > 0 ? W / total : 1 // pixels per second
  const bpm = project.bpm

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

  // ---------- drawing ----------
  useEffect(() => {
    const c = canvas.current
    if (!c || !media || !clip || !rp) return
    c.width = W
    c.height = H
    const g = c.getContext('2d')!
    g.clearRect(0, 0, W, H)
    // beat grid
    const spb = 60 / bpm
    for (let k = 0, t = 0; t <= total; k++, t = k * spb) {
      g.fillStyle = k % 4 === 0 ? 'rgba(120,110,150,0.35)' : 'rgba(120,110,150,0.13)'
      g.fillRect(Math.round(t * pps), 0, 1, H)
      if (k % 4 === 0 && pps * spb * 4 > 28) {
        g.fillStyle = 'rgba(120,110,150,0.8)'
        g.font = '10px system-ui'
        g.fillText(String(k / 4 + 1), Math.round(t * pps) + 3, 11)
      }
    }
    const d = media.buffer.getChannelData(0)
    const sr = media.buffer.sampleRate
    for (const s of lay) {
      const x0 = Math.round(s.at * pps)
      const x1 = Math.round((s.at + s.dur) * pps)
      const col = s.color ?? '#7c6cdc'
      g.globalAlpha = s.mute ? 0.06 : 0.16
      g.fillStyle = col
      g.fillRect(x0, 0, x1 - x0, H)
      g.globalAlpha = s.mute ? 0.25 : 0.9
      const cut = sliceCut(project, arr, clip, s)!
      const len = cut.end - cut.start
      // which way the source runs while this piece plays
      const forward = cut.start === rp.cut.start + s.from ? !s.reverse : !!s.reverse
      for (let x = x0; x < x1; x++) {
        const u0 = ((x - x0) / (x1 - x0)) * len
        const u1 = ((x + 1 - x0) / (x1 - x0)) * len
        const a = forward ? cut.start + u0 : cut.end - u1
        const b = forward ? cut.start + u1 : cut.end - u0
        const i0 = Math.max(0, Math.floor(a * sr))
        const i1 = Math.min(d.length, Math.max(i0 + 1, Math.floor(b * sr)))
        let lo = 0
        let hi = 0
        const step = Math.max(1, Math.floor((i1 - i0) / 200))
        for (let i = i0; i < i1; i += step) {
          const v = d[i]
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
        const mid = H / 2 + 6
        g.fillRect(x, mid - hi * (H / 2 - 10), 1, Math.max(1, (hi - lo) * (H / 2 - 10)))
      }
      g.globalAlpha = 1
      g.fillStyle = 'rgba(30,26,40,0.55)'
      g.fillRect(x0, 0, 1, H)
      // marks: reversed, pitch, gain
      const tags = [s.reverse ? '◀' : '', s.pitch ? `${s.pitch > 0 ? '+' : ''}${s.pitch} st` : '', s.gain ? `${s.gain > 0 ? '+' : ''}${s.gain} dB` : '', s.mute ? 'muted' : ''].filter(Boolean).join(' · ')
      if (tags && x1 - x0 > 30) {
        g.fillStyle = 'rgba(30,26,40,0.85)'
        g.font = '10px system-ui'
        g.fillText(tags, x0 + 4, H - 6, x1 - x0 - 8)
      }
    }
  }, [lay, media, W, pps, total, bpm, project, arr, clip, rp])

  // ---------- helpers ----------
  const edges = useMemo(() => [...lay.map((s) => s.at), total], [lay, total])
  function timeAt(clientX: number, free = false) {
    const r = canvas.current!.getBoundingClientRect()
    let t = Math.max(0, Math.min(total, (clientX - r.left) / pps))
    if (free) return t
    // slice edges pull within 6 px, then the grid
    const near = edges.find((e) => Math.abs(e - t) * pps < 6)
    if (near !== undefined) return near
    if (snap > 0) {
      const step = beatsToSeconds(snap, bpm)
      t = Math.min(total, Math.round(t / step) * step)
    }
    return t
  }
  const sliceAt = (t: number) => lay.find((s) => t >= s.at && t < s.at + s.dur) ?? lay[lay.length - 1]
  function selectIds(ids: Id[]) {
    const s = useStore.getState()
    const c = currentArrangement(s).clips.find((x) => x.id === clipId)
    if (!c) return
    const l = layout(s.project, currentArrangement(s), c).filter((x) => ids.includes(x.id))
    if (!l.length) return setSel(null)
    setSel({ a: l[0].at, b: l[l.length - 1].at + l[l.length - 1].dur })
  }
  /** Do something to the selected part (it becomes its own slices first). */
  function onSel(fn: Parameters<typeof editRange>[3]) {
    if (!sel) return
    const ids = editRange(clipId, sel.a, sel.b, fn)
    selectIds(ids)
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
    setPlaying(false)
  }
  async function play(from: number, to = total, again = loop) {
    stopPreview()
    const s = useStore.getState()
    const a = currentArrangement(s)
    const c = a.clips.find((x) => x.id === clipId)
    const m = rp && s.media[rp.song.id]
    if (!c || !m || to - from < 0.01) return
    await wake()
    const evs = chopEvents(s.project, a, { ...c, start: 0, offset: 0, length: 1e6 })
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
      const t = from + (Tone.now() - t0)
      if (head.current) {
        head.current.style.display = t >= from ? 'block' : 'none'
        head.current.style.transform = `translateX(${Math.min(to, t) * pps}px)`
      }
      raf.current = requestAnimationFrame(tick)
    }
    tick()
    timers.current.push(
      setTimeout(() => (again ? play(from === to ? 0 : from, to, true) : stopPreview()), (to - from + 0.05) * 1000),
    )
  }
  const togglePlay = () => (playing ? stopPreview() : sel && sel.b - sel.a > 0.01 ? play(sel.a, sel.b) : play(cursor >= total - 0.01 ? 0 : cursor))

  useEffect(() => () => stopPreview(), []) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- mouse ----------
  function onDown(e: React.PointerEvent) {
    if (e.button !== 0 || !lay.length) return
    e.preventDefault()
    const t = timeAt(e.clientX, e.altKey)
    const x0 = e.clientX
    const onSelected = sel && t >= sel.a && t <= sel.b && sel.b - sel.a > 0.005 && !e.shiftKey
    if (onSelected) {
      // Drag the selected part somewhere else.
      let ids: Id[] | null = null
      const move = (ev: PointerEvent) => {
        if (Math.abs(ev.clientX - x0) < 5) return
        if (!ids) ids = editRange(clipId, sel.a, sel.b, (p) => ({ slices: [...p.before, ...p.inside, ...p.after] }))
        const tt = timeAt(ev.clientX, true)
        // nearest edge between the other slices
        const cur = layoutNow()
        const rest = cur.filter((x) => !ids!.includes(x.id))
        let idx = rest.findIndex((x) => tt < x.at + x.dur / 2)
        if (idx < 0) idx = rest.length
        const sx = idx < rest.length ? rest[idx].at : rest.length ? rest[rest.length - 1].at + rest[rest.length - 1].dur : 0
        setDrop(sx)
        ;(move as unknown as { idx: number }).idx = idx
      }
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        setDrop(null)
        const idx = (move as unknown as { idx?: number }).idx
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
  function layoutNow() {
    const s = useStore.getState()
    const a = currentArrangement(s)
    const c = a.clips.find((x) => x.id === clipId)
    return c ? layout(s.project, a, c) : []
  }
  /** A click picks the slice under it and plays it. */
  function clickAt(t: number) {
    setCursor(t)
    const s = sliceAt(t)
    if (!s) return
    setSel({ a: s.at, b: s.at + s.dur })
    play(s.at, s.at + s.dur, false)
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
  const act = {
    cut: () => sel && (sel.b - sel.a < 0.005 ? splitAtTime(clipId, sel.a) : onSel((p) => ({ slices: [...p.before, ...p.inside, ...p.after] }))),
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
      const ids = editRange(clipId, sel.a, sel.b, (p) => {
        clipboard = p.inside
        return { slices: [...p.before, ...p.inside, ...p.after] }
      })
      selectIds(ids)
    },
    paste: () => clipboard.length && selectIds(insertSlices(clipId, sel ? sel.b : cursor, clipboard)),
    reverse: () => onSel((p) => ({ slices: [...p.before, ...p.inside.map((x) => ({ ...x, reverse: !x.reverse || undefined })), ...p.after] })),
    pitch: (d: number) => onSel((p) => ({ slices: [...p.before, ...p.inside.map((x) => ({ ...x, pitch: Math.max(-24, Math.min(24, (x.pitch ?? 0) + d)) || undefined })), ...p.after] })),
    gain: (d: number) => onSel((p) => ({ slices: [...p.before, ...p.inside.map((x) => ({ ...x, gain: Math.max(-30, Math.min(12, (x.gain ?? 0) + d)) || undefined })), ...p.after] })),
    color: (c: string | undefined) => onSel((p) => ({ slices: [...p.before, ...p.inside.map((x) => ({ ...x, color: c })), ...p.after] })),
    all: () => setSel({ a: 0, b: total }),
    /** ← / →: the previous / next slice (Shift: grow the selection by one slice). */
    step: (dir: number, grow: boolean) => {
      if (!lay.length) return
      const a = sel?.a ?? cursor
      const b = sel?.b ?? cursor
      const edges = [...lay.map((x) => x.at), total]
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
      else if (ctrl && k === 'd') a.dup()
      else if (ctrl && k === 'c') a.copy()
      else if (ctrl && k === 'v') a.paste()
      else if (ctrl && k === 'a') a.all()
      else if (ctrl && (k === 'z' || k === 'y')) done = false
      else if (!ctrl && e.key === 'ArrowRight') a.step(1, e.shiftKey)
      else if (!ctrl && e.key === 'ArrowLeft') a.step(-1, e.shiftKey)
      else if (!ctrl && k === 'l') a.loop()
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
  const one = selected.length > 0 ? selected : []
  const pitchV = one.length ? (one[0].pitch ?? 0) : 0
  const gainV = one.length ? (one[0].gain ?? 0) : 0
  const has = !!sel && sel.b - sel.a > 0.005

  return (
    <div className="chop-back" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="chop-win" role="dialog" aria-label="Chop">
        <header className="chop-head">
          <b>{clipLabel(project, clip)}</b>
          <span className="chop-len">{total.toFixed(2)} s</span>
          <div className="spacer" />
          <button className="btn ghost small" onClick={() => (stopPreview(), resetChop(clipId), close())} title="Throw the chop away: the clip plays like before">
            Reset
          </button>
          <button className="btn small" onClick={close} title="Done (Esc)">
            Done
          </button>
        </header>
        <div className="chop-tools">
          <button className="btn icon" onClick={togglePlay} aria-label={playing ? 'Stop' : 'Play'} title={playing ? 'Stop (Space)' : 'Play the chop from the cursor, or the selection (Space)'}>
            {playing ? <StopIcon /> : <PlayIcon />}
          </button>
          <button className={`btn ghost small ${loop ? 'on' : ''}`} onClick={() => setLoop(!loop)} title="Keep looping while you edit (L)">
            🔁
          </button>
          <label className="chop-snap" title="Cuts and selections snap to this (hold Alt for none)">
            Snap
            <select value={snap} onChange={(e) => setSnap(+e.target.value)}>
              {SNAPS.map(([n, v]) => (
                <option key={n} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button className="btn ghost small" onClick={() => setZoom((z) => Math.max(1, z / 1.5))} title="Zoom out (Ctrl+wheel)" aria-label="Zoom out">
            −
          </button>
          <button className="btn ghost small" onClick={() => setZoom((z) => Math.min(40, z * 1.5))} title="Zoom in (Ctrl+wheel)" aria-label="Zoom in">
            +
          </button>
        </div>
        <div className="chop-scroll" ref={scroller}>
          <div className="chop-track" style={{ width: W, height: H }} onPointerDown={onDown} onDoubleClick={(e) => splitAtTime(clipId, timeAt(e.clientX, e.altKey))}>
            <canvas ref={canvas} style={{ width: W, height: H }} />
            {sel && <div className="chop-sel" style={{ left: sel.a * pps, width: Math.max(1, (sel.b - sel.a) * pps) }} />}
            <div className="chop-cursor" style={{ left: cursor * pps }} />
            {drop !== null && <div className="chop-drop" style={{ left: drop * pps }} />}
            <div className="chop-head-line" ref={head} />
          </div>
        </div>
        <div className="chop-actions">
          <button className="btn ghost small" disabled={!sel} onClick={act.cut} title="Cut the selection out as its own piece; double-click the track to cut at a spot (S)">
            ✂ Cut
          </button>
          <button className="btn ghost small" disabled={!has} onClick={act.dup} title="Repeat it right after (Ctrl+D)">
            ⧉ Repeat
          </button>
          <button className="btn ghost small" disabled={!has} onClick={act.copy} title="Copy (Ctrl+C)">
            Copy
          </button>
          <button className="btn ghost small" disabled={!clipboard.length} onClick={act.paste} title="Paste at the cursor (Ctrl+V)">
            Paste
          </button>
          <button className={`btn ghost small ${one.length && one.every((x) => x.mute) ? 'on' : ''}`} disabled={!has} onClick={act.mute} title="Mute: silent, but it keeps its place (M)">
            Mute
          </button>
          <button className="btn ghost small" disabled={!has} onClick={act.del} title="Delete: the rest moves up (Del)">
            Delete
          </button>
          <span className="chop-sep" />
          <button className={`btn ghost small ${one.length && one.every((x) => x.reverse) ? 'on' : ''}`} disabled={!has} onClick={act.reverse} title="Play it backwards (R)">
            ◀ Reverse
          </button>
          <span className="chop-step" title="Pitch in semitones (− / +)">
            <button className="btn ghost small" disabled={!has} onClick={() => act.pitch(-1)} aria-label="Pitch down">
              −
            </button>
            <span>{pitchV > 0 ? `+${pitchV}` : pitchV} st</span>
            <button className="btn ghost small" disabled={!has} onClick={() => act.pitch(1)} aria-label="Pitch up">
              +
            </button>
          </span>
          <span className="chop-step" title="Volume in dB">
            <button className="btn ghost small" disabled={!has} onClick={() => act.gain(-1)} aria-label="Quieter">
              −
            </button>
            <span>{gainV > 0 ? `+${gainV}` : gainV} dB</span>
            <button className="btn ghost small" disabled={!has} onClick={() => act.gain(1)} aria-label="Louder">
              +
            </button>
          </span>
          <span className="chop-sep" />
          <span className="chop-colors" title="Color the selected part">
            <button className="swatch-btn none" disabled={!has} onClick={() => act.color(undefined)} aria-label="No color" />
            {PAD_COLORS.slice(0, 8).map((c) => (
              <button key={c} className="swatch-btn" disabled={!has} style={{ background: c }} onClick={() => act.color(c)} aria-label="Color" />
            ))}
          </span>
        </div>
      </div>
    </div>
  )
}
