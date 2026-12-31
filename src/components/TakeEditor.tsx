import { useEffect, useMemo, useRef, useState } from 'react'
import { BeatEditor } from './BeatEditor'
import * as Tone from 'tone'
import { DREAM_CANVAS, KIT_ID, PAD_COLORS, PAD_STRIPS, useStore, type Hit, type Id } from '../store'
import * as pat from '../project/patterns'
import { bankPads, beatsToSeconds, secondsToBeats, uid } from '../project/sound'
import { extFor, hitBeats, padBeats } from '../project/hits'
import { getSound, playHit, prepareHits, wake } from '../audio/engine'
import { isPreviewing, patternPosition, runningPatternId, togglePatternPlay } from '../audio/recorder'
import { stopPlaylist } from '../audio/transport'
import { PlayIcon, StopIcon } from '../ui/icons'
import { Slider } from './SoundEditor'
import { Icon } from '../ui/icons'
import './TakeEditor.css'

/**
 * The take editor: one lane per pad, every hit a block with its own waveform. Move hits (also to
 * another pad), trim their start, change how long they play, fade their edges, set volume and
 * pitch per hit, select many, copy and paste, fix the timing, zoom, and play from any spot.
 */

const BPB = 4
const GEAR = 'M8 5.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4'
const LANE = 64
const SNAPS = [
  { v: 1, l: '1/4' },
  { v: 0.5, l: '1/8' },
  { v: 0.25, l: '1/16' },
  { v: 0.125, l: '1/32' },
  { v: 0, l: 'Off' },
]
/** Empty room after the take, to drag hits into (the take grows when they land there). */
const SPARE = BPB
const MIN_PPB = 12
const MAX_PPB = 640
let clipboard: Hit[] = []

/**
 * Giving a hit another pad: it keeps its place, volume, pitch, fades and how long it plays (cut short
 * if the new sound is shorter). The start trim and extension belonged to the old sound, so they go.
 */
function setPad(h: Hit, pad: number) {
  if (h.pad === pad) return
  h.pad = pad
  delete h.trim
  delete h.ext
}

/** The take grows (in whole bars) to hold the changed hits' ends; it never gets shorter than it was (len0). */
function fitLength(x: { length: number; hits: Hit[] }, len0: number, ids: Set<Id>) {
  const end = Math.max(0, ...x.hits.filter((h) => ids.has(h.id)).map((h) => h.beat + (h.length ?? 0.25)))
  x.length = Math.max(len0, Math.ceil(end / BPB - 1e-3) * BPB)
}

/** Two hits of one pad on the same spot: keep the one just placed (prefer), drop the other. */
function dedupe(hits: Hit[], prefer: Set<Id>) {
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i]
    const twin = hits.find((x) => x !== h && x.pad === h.pad && Math.abs(x.beat - h.beat) < 0.01)
    if (twin && (!prefer.has(h.id) || prefer.has(twin.id)) && (prefer.has(twin.id) || hits.indexOf(twin) < i)) hits.splice(i, 1)
  }
  hits.sort((a, b) => a.beat - b.beat)
}
const snapTo = (b: number, g: number) => (g > 0 ? Math.round(b / g) * g : b)
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
const signed = (v: number) => (v > 0 ? `+${v}` : String(v))

export function TakeEditor() {
  const open = useStore((s) => s.takeEditor)
  const kitOpen = useStore((s) => s.kitOpen)
  const songId = useStore((s) => s.songId)
  const bank: Id | null = kitOpen ? KIT_ID : songId
  const project = useStore((s) => s.project)
  const patternId = useStore((s) => s.patternId)
  const playing = useStore((s) => s.playing)
  const recording = useStore((s) => s.recording)
  const p = project.patterns.find((x) => x.id === patternId && x.bank === bank)
  const adv = useStore((s) => s.options.teAdvanced)
  const along = useStore((s) => s.options.teAlong)
  const setOption = useStore((s) => s.setOption)

  const [ppb, setPpb] = useState(90)
  const [snap, setSnap] = useState(0.25)
  const [sel, setSel] = useState<Set<Id>>(new Set())
  const [extra, setExtra] = useState<number[]>([])
  const [cursor, setCursor] = useState(0)
  const [strength, setStrength] = useState(1)
  const [swing, setSwing] = useState(0)
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const lanesRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLElement>(null)

  useEffect(() => setSel(new Set()), [p?.id])
  // Fit the whole take into view when a take is opened.
  const fitLen = p ? Math.max(p.length, BPB, ...p.hits.map((h) => h.beat + hitBeats(project, p, h))) + SPARE : 0
  // How the take was when it was opened, for Reset.
  const opened = useRef<{ id: Id; hits: Hit[]; length: number } | null>(null)
  useEffect(() => {
    if (!open) opened.current = null
    else if (p && opened.current?.id !== p.id) opened.current = { id: p.id, hits: JSON.parse(JSON.stringify(p.hits)), length: p.length }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, p?.id])
  useEffect(() => {
    const el = scrollRef.current
    if (!open || !el || !fitLen) return
    setPpb(clamp(Math.floor((el.clientWidth - 8) / fitLen), MIN_PPB, MAX_PPB))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, p?.id])

  const pads = useMemo(() => (bank ? bankPads(project, bank) : []), [project, bank])
  const lanes = useMemo(() => {
    const used = new Set(p?.hits.map((h) => h.pad) ?? [])
    for (const x of extra) used.add(x)
    return [...used].sort((a, b) => a - b)
  }, [p?.hits, extra])

  // Playhead.
  useEffect(() => {
    if (!open) return
    let raf = 0
    const loop = () => {
      const el = headRef.current
      if (el) {
        const pos = p && runningPatternId() === p.id ? patternPosition() : null
        el.style.display = pos === null ? 'none' : ''
        if (pos !== null) el.style.transform = `translateX(${pos * ppb}px)`
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [open, p, ppb])

  if (!open || !bank) return null
  if (p?.seq) return <BeatEditor p={p} bank={bank} />
  if (!p) {
    return (
      <section className="panel take-editor">
        <div className="te-bar">
          <b>Take editor</b>
          <button className="btn small te-close" onClick={() => useStore.setState({ takeEditor: false })}>
            Close
          </button>
        </div>
      </section>
    )
  }

  const pid = p.id
  const len = Math.max(p.length, BPB)
  const total = Math.max(len, ...p.hits.map((h) => h.beat + hitBeats(project, p, h))) + SPARE
  const width = total * ppb
  const snapAtOpen = opened.current?.id === pid ? opened.current : null
  const changed = !!snapAtOpen && (snapAtOpen.length !== p.length || JSON.stringify(snapAtOpen.hits) !== JSON.stringify(p.hits))
  const bpm = project.bpm
  const bs = 60 / bpm
  const previewing = playing && !recording && isPreviewing() && runningPatternId() === pid
  const selHits = p.hits.filter((h) => sel.has(h.id))
  const laneOf = (pad: number) => lanes.indexOf(pad)
  const padName = (i: number) => pads[i]?.cut.name ?? `Pad ${i + 1}`
  const withSound = pads.map((x, i) => (x ? i : -1)).filter((i) => i >= 0)

  const posOf = (clientX: number, clientY: number) => {
    const r = lanesRef.current!.getBoundingClientRect()
    return { beat: (clientX - r.left) / ppb, lane: Math.floor((clientY - r.top) / LANE), x: clientX - r.left, y: clientY - r.top }
  }
  const focus = () => rootRef.current?.focus({ preventScroll: true })
  const listen = (move: (e: PointerEvent) => void, up: (e: PointerEvent) => void) => {
    const u = (e: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', u)
      up(e)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', u)
  }
  const update = (recipe: (hits: Hit[]) => void, key?: string) => pat.updatePattern(pid, (x) => recipe(x.hits), key)
  /** How long every hit plays right now: moving hits keeps these, so nothing stretches or shrinks. */
  const heardNow = () => new Map(p!.hits.map((h) => [h.id, hitBeats(project, p!, h)]))
  const keepLengths = (hits: Hit[], heard: Map<Id, number>) => {
    for (const h of hits) if (h.length === undefined && heard.has(h.id)) h.length = heard.get(h.id)
  }

  async function audition(h: Hit) {
    if (previewing) return
    await wake()
    await prepareHits(bank!, [h])
    const cur = pat.patternById(pid)
    const hh = cur?.hits.find((x) => x.id === h.id) ?? h
    playHit(bank!, hh, Tone.now() + 0.01, (cur ? hitBeats(project, cur, hh) : 1) * bs)
  }

  function playFrom(beat: number) {
    setCursor(beat)
    if (useStore.getState().playing) stopPlaylist()
    void togglePatternPlay(beat, !useStore.getState().options.teAlong)
  }

  // ---------- hit dragging ----------
  function onHitDown(e: React.PointerEvent, h: Hit) {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    focus()
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const n = new Set(sel)
      if (n.has(h.id)) n.delete(h.id)
      else n.add(h.id)
      return setSel(n)
    }
    const ids = sel.has(h.id) ? [...sel] : [h.id]
    if (!sel.has(h.id)) setSel(new Set([h.id]))
    const start = p!.hits.filter((x) => ids.includes(x.id)).map((x) => ({ id: x.id, beat: x.beat, lane: laneOf(x.pad), pad: x.pad, trim: x.trim, ext: x.ext }))
    const minB = Math.min(...start.map((s) => s.beat))
    const maxB = Math.max(...start.map((s) => s.beat))
    const x0 = e.clientX
    const y0 = e.clientY
    const heard = heardNow()
    const len0 = p!.length
    const key = `te-move-${Date.now()}`
    let moved = false
    listen(
      (ev) => {
        if (!moved && Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 3) return
        moved = true
        const g = ev.altKey ? 0 : snap
        let delta = snapTo(h.beat + (ev.clientX - x0) / ppb, g) - h.beat
        delta = clamp(delta, -minB, total - 0.25 - maxB)
        const dl = Math.round((ev.clientY - y0) / LANE)
        const lanesOk = start.every((s) => lanes[s.lane + dl] !== undefined)
        pat.updatePattern(pid, (take) => {
          const hits = take.hits
          keepLengths(hits, heard)
          for (const s of start) {
            const x = hits.find((y) => y.id === s.id)
            if (!x) continue
            x.beat = s.beat + delta
            // Back on its own pad: the trim and extension come back too.
            if (!lanesOk || lanes[s.lane + dl] === s.pad) Object.assign(x, { pad: s.pad, trim: s.trim, ext: s.ext })
            else setPad(x, lanes[s.lane + dl])
          }
          fitLength(take, len0, new Set(ids))
        }, key)
      },
      () => {
        if (moved) update((hits) => dedupe(hits, new Set(ids)), key)
        useStore.getState().endGesture()
        if (!moved) {
          setSel(new Set([h.id]))
          void audition(h)
        }
      },
    )
  }

  /** Left edge: trim the start of the sound (the end stays where it is). */
  function onTrimDown(e: React.PointerEvent, h: Hit) {
    e.stopPropagation()
    e.preventDefault()
    if (e.button !== 0) return
    const x0 = e.clientX
    const heard = hitBeats(project, p!, h)
    const trim0 = h.trim ?? 0
    const key = `te-trim-${h.id}-${Date.now()}`
    setSel(new Set([h.id]))
    listen(
      (ev) => {
        const g = ev.altKey ? 0 : snap
        let d = snapTo(h.beat + (ev.clientX - x0) / ppb, g) - h.beat
        d = clamp(d, Math.max(-secondsToBeats(trim0, bpm), -h.beat), heard - 0.05)
        pat.setHit(pid, h.id, { beat: h.beat + d, trim: Math.max(0, trim0 + beatsToSeconds(d, bpm)), length: h.length !== undefined ? h.length - d : undefined }, key)
      },
      () => useStore.getState().endGesture(),
    )
  }

  /** Right edge: how long it plays. */
  function onLenDown(e: React.PointerEvent, h: Hit) {
    e.stopPropagation()
    e.preventDefault()
    if (e.button !== 0) return
    const x0 = e.clientX
    const l0 = hitBeats(project, p!, h)
    const plain = { ...h, ext: undefined }
    // Longer than the pad: the song carries on after the pad's end (as far as the song goes).
    const max = padBeats(project, bank!, h.pad, h.pitch, extFor(project, bank!, plain, 1e9)) - secondsToBeats(h.trim ?? 0, bpm)
    const key = `te-len-${h.id}-${Date.now()}`
    const heard = heardNow()
    const len0 = p!.length
    setSel(new Set([h.id]))
    listen(
      (ev) => {
        const g = ev.altKey ? 0 : snap
        const end = snapTo(h.beat + l0 + (ev.clientX - x0) / ppb, g)
        const length = clamp(end - h.beat, 0.05, max)
        // Past the end of the take: the take gets longer with it.
        pat.updatePattern(pid, (take) => {
          keepLengths(take.hits, heard)
          const x = take.hits.find((y) => y.id === h.id)
          if (!x) return
          x.length = length
          x.ext = extFor(project, bank!, plain, length) || undefined
          fitLength(take, len0, new Set([h.id]))
        }, key)
      },
      () => {
        useStore.getState().endGesture()
        const hh = pat.patternById(pid)?.hits.find((x) => x.id === h.id)
        if (hh) void prepareHits(bank!, [hh])
      },
    )
  }

  /** Corner handles: fade in / fade out. */
  function onFadeDown(e: React.PointerEvent, h: Hit, which: 'fadeIn' | 'fadeOut') {
    e.stopPropagation()
    e.preventDefault()
    if (e.button !== 0) return
    const x0 = e.clientX
    const f0 = h[which] ?? 0
    const dur = beatsToSeconds(hitBeats(project, p!, h), bpm)
    const key = `te-${which}-${h.id}-${Date.now()}`
    setSel(new Set([h.id]))
    listen(
      (ev) => {
        const dx = beatsToSeconds((ev.clientX - x0) / ppb, bpm) * (which === 'fadeIn' ? 1 : -1)
        pat.setHit(pid, h.id, { [which]: +clamp(f0 + dx, 0, dur * 0.95).toFixed(3) }, key)
      },
      () => useStore.getState().endGesture(),
    )
  }

  // ---------- empty space: box select, click to place the cursor, double-click to add ----------
  function onLanesDown(e: React.PointerEvent) {
    if (e.button !== 0) return
    focus()
    const a = posOf(e.clientX, e.clientY)
    const add = e.shiftKey || e.ctrlKey || e.metaKey
    const base = add ? new Set(sel) : new Set<Id>()
    let moved = false
    listen(
      (ev) => {
        const b = posOf(ev.clientX, ev.clientY)
        if (!moved && Math.abs(b.x - a.x) < 4 && Math.abs(b.y - a.y) < 4) return
        moved = true
        const r = { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y) }
        setBox(r)
        const n = new Set(base)
        for (const h of p!.hits) {
          const l = laneOf(h.pad)
          const hx0 = h.beat * ppb
          const hx1 = hx0 + hitBeats(project, p!, h) * ppb
          if (hx1 >= r.x0 && hx0 <= r.x1 && (l + 1) * LANE >= r.y0 && l * LANE <= r.y1) n.add(h.id)
        }
        setSel(n)
      },
      () => {
        setBox(null)
        if (!moved) {
          if (!add) setSel(new Set())
          setCursor(clamp(snapTo(a.beat, snap), 0, len))
        }
      },
    )
  }

  function onLanesDouble(e: React.MouseEvent) {
    const a = posOf(e.clientX, e.clientY)
    const pad = lanes[a.lane]
    if (pad === undefined) return
    const beat = clamp(snap > 0 ? Math.floor(a.beat / snap) * snap : a.beat, 0, len - 0.001)
    const id = pat.addHit(pid, pad, beat)
    setSel(new Set([id]))
    const h = pat.patternById(pid)?.hits.find((x) => x.id === id)
    if (h) void audition(h)
  }

  // ---------- keyboard ----------
  function onKey(e: React.KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey
    const k = e.key.toLowerCase()
    let handled = true
    if (k === 'delete' || k === 'backspace') {
      if (sel.size) pat.removeHits(pid, [...sel])
      setSel(new Set())
    } else if (mod && k === 'a') setSel(new Set(p!.hits.map((h) => h.id)))
    else if (mod && k === 'c') copySel()
    else if (mod && k === 'x') {
      copySel()
      pat.removeHits(pid, [...sel])
      setSel(new Set())
    } else if (mod && k === 'v') paste(cursor)
    else if (mod && k === 'd') duplicateSel()
    else if (k === 'escape') setSel(new Set())
    else if (k === ' ') previewing ? stopPlaylist() : playFrom(cursor)
    else if ((k === 'arrowleft' || k === 'arrowright') && sel.size) {
      const step = (e.altKey ? 0.01 : snap || 0.0625) * (k === 'arrowleft' ? -1 : 1)
      const minB = Math.min(...selHits.map((h) => h.beat))
      const maxB = Math.max(...selHits.map((h) => h.beat))
      const d = clamp(step, -minB, len - 0.001 - maxB)
      const heard = heardNow()
      update((hits) => {
        keepLengths(hits, heard)
        hits.forEach((h) => sel.has(h.id) && (h.beat += d))
        dedupe(hits, sel)
      }, `te-nudge-${[...sel].join()}`)
    } else if ((k === 'arrowup' || k === 'arrowdown') && sel.size) {
      const dl = k === 'arrowup' ? -1 : 1
      if (selHits.every((h) => lanes[laneOf(h.pad) + dl] !== undefined))
        update((hits) => {
          hits.forEach((h) => sel.has(h.id) && setPad(h, lanes[laneOf(h.pad) + dl]))
          dedupe(hits, sel)
        })
    } else handled = false
    if (handled) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  function copySel() {
    if (!selHits.length) return
    const min = Math.min(...selHits.map((h) => h.beat))
    clipboard = selHits.map((h) => ({ ...h, beat: h.beat - min }))
  }
  function paste(at: number) {
    if (!clipboard.length) return
    const ids: Id[] = []
    update((hits) => {
      for (const c of clipboard) {
        const beat = at + c.beat
        if (beat >= len - 1e-6) continue
        const id = uid()
        ids.push(id)
        hits.push({ ...c, id, beat })
      }
      dedupe(hits, new Set(ids))
    })
    setSel(new Set(ids))
  }
  function duplicateSel() {
    if (!selHits.length) return
    const min = Math.min(...selHits.map((h) => h.beat))
    const end = Math.max(...selHits.map((h) => h.beat + hitBeats(project, p!, h)))
    const g = snap || 0.25
    copySel()
    paste(min + Math.ceil((end - min) / g - 1e-6) * g)
  }

  // ---------- whole-take tools ----------
  function fixTiming() {
    const g = snap || 0.25
    const ids = sel.size ? sel : new Set(p!.hits.map((h) => h.id))
    const heard = heardNow()
    update((hits) => {
      keepLengths(hits, heard)
      for (const h of hits) {
        if (!ids.has(h.id)) continue
        const n = Math.round(h.beat / g)
        // Swing pushes every second step later.
        const target = n * g + (n % 2 ? swing * g * 0.5 : 0)
        h.beat = clamp(h.beat + (target - h.beat) * strength, 0, len - 0.001)
      }
      dedupe(hits, new Set())
    })
  }
  function trimSilence() {
    if (!p!.hits.length) return
    const first = Math.min(...p!.hits.map((h) => h.beat))
    const shift = Math.floor(first / 0.25 + 1e-6) * 0.25
    const end = Math.max(...p!.hits.map((h) => h.beat - shift + hitBeats(project, p!, h)))
    pat.updatePattern(pid, (x) => {
      for (const h of x.hits) h.beat -= shift
      x.length = Math.max(BPB, Math.ceil(end / BPB - 0.02) * BPB)
    })
  }
  const setLength = (bars: number) => pat.updatePattern(pid, (x) => void (x.length = bars * BPB))
  const zoom = (f: number) => setPpb((z) => clamp(Math.round(z * f), MIN_PPB, MAX_PPB))
  const setSelected = (patch: Partial<Hit>, field: string) => update((hits) => hits.forEach((h) => sel.has(h.id) && Object.assign(h, patch)), `te-set-${field}-${[...sel].join()}`)
  const first = selHits[0]
  const bars = len / BPB

  return (
    <section className="panel take-editor" ref={rootRef} tabIndex={0} onKeyDown={onKey} aria-label="Take editor">
      <div className="te-bar">
        <button className="icon-btn" onClick={() => (previewing ? stopPlaylist() : playFrom(cursor))} disabled={recording || p.length <= 0} aria-label={previewing ? 'Stop' : 'Play'} title="Play from the marker (Space)">
          {previewing ? <StopIcon /> : <PlayIcon />}
        </button>
        <b className="te-name" style={{ '--c': p.color } as React.CSSProperties}>
          {p.name}
        </b>
        <div className="te-zoom" role="group" aria-label="Zoom">
          <button className="btn small" onClick={() => zoom(1 / 1.5)} aria-label="Zoom out" title="Zoom out (Ctrl + wheel)">
            −
          </button>
          <button className="btn small" onClick={() => zoom(1.5)} aria-label="Zoom in" title="Zoom in (Ctrl + wheel)">
            +
          </button>
        </div>
        <label className="check te-along" title="On: the playlist or song you chose under Record plays along. Off: only this take plays.">
          <input type="checkbox" checked={along} onChange={() => setOption({ teAlong: !along })} />
          Play along
        </label>
        <button
          className="btn small"
          disabled={!changed}
          onClick={() => snapAtOpen && pat.updatePattern(pid, (x) => {
            x.hits = JSON.parse(JSON.stringify(snapAtOpen.hits))
            x.length = snapAtOpen.length
          })}
          title="Back to how this take was when you opened it"
        >
          Reset
        </button>
        <button className={`btn small ${adv ? 'chosen' : ''}`} aria-pressed={adv} onClick={() => setOption({ teAdvanced: !adv })} title="Show or hide the settings (stays as you leave it)">
          <Icon d={GEAR} size={14} /> Settings
        </button>
        <button className="btn small te-close" onClick={() => useStore.setState({ takeEditor: false })}>
          Close
        </button>
      </div>

      {adv && (
        <div className="te-bar te-adv">
        <label className="te-field" title="How long the take is before it goes round">
          Length
          <select className="select" value={bars} onChange={(e) => setLength(Number(e.target.value))}>
            {[...new Set([1, 2, 4, 8, 16, bars])].sort((a, b) => a - b).map((b) => (
              <option key={b} value={b}>
                {+b.toFixed(2)} {b === 1 ? 'bar' : 'bars'}
              </option>
            ))}
          </select>
        </label>
        <button className="btn small" onClick={trimSilence} title="Move the first hit to the start and cut the empty end off (whole bars)">
          Trim silence
        </button>
        <label className="te-field" title="Hits move in these steps (hold Alt while dragging for free movement)">
          Snap
          <select className="select" value={snap} onChange={(e) => setSnap(Number(e.target.value))}>
            {SNAPS.map((s) => (
              <option key={s.v} value={s.v}>
                {s.l}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn small"
          onClick={() => {
            const id = pat.duplicatePattern(pid)
            if (id) useStore.setState({ patternId: id })
          }}
          title="Copy this take to make a variation"
        >
          Copy take
        </button>
        </div>
      )}
      {adv && (
      <div className="te-bar te-timing">
        <button className="btn small" onClick={fixTiming} title={sel.size ? 'Pull the selected hits onto the snap grid' : 'Pull every hit onto the snap grid'}>
          Fix timing{sel.size ? ` (${sel.size})` : ''}
        </button>
        <div className="te-slider">
          <Slider label="Strength" title="100% = exactly on the grid; less keeps some of your feel" min={0} max={1} step={0.05} value={strength} format={(v) => `${Math.round(v * 100)}%`} onChange={setStrength} reset={() => setStrength(1)} />
        </div>
        <div className="te-slider">
          <Slider label="Swing" title="Pushes every second step a little later, for a bouncy groove" min={0} max={0.75} step={0.05} value={swing} format={(v) => `${Math.round(v * 100)}%`} onChange={setSwing} reset={() => setSwing(0)} />
        </div>
      </div>
      )}

      <div className="te-main">
        <div className="te-heads">
          <div className="te-ruler-pad" />
          {lanes.map((i) => (
            <button key={i} className="te-head" style={{ height: LANE, '--c': PAD_COLORS[i] } as React.CSSProperties} onPointerDown={() => void wake().then(() => playHit(bank, { id: '', pad: i, beat: 0 }, Tone.now(), padBeats(project, bank, i) * bs))} title={`${padName(i)} — click to hear`}>
              <span className="te-sw" />
              <span className="te-head-name">{padName(i)}</span>
            </button>
          ))}
          <select
            className="select te-add-lane"
            value=""
            aria-label="Add a lane"
            onChange={(e) => {
              const v = Number(e.target.value)
              if (!Number.isNaN(v)) setExtra((x) => [...x, v])
            }}
          >
            <option value="">+ Lane</option>
            {withSound
              .filter((i) => !lanes.includes(i))
              .map((i) => (
                <option key={i} value={i}>
                  {i + 1} · {padName(i)}
                </option>
              ))}
          </select>
        </div>
        <div
          className="te-scroll"
          ref={scrollRef}
          onWheel={(e) => {
            if (!e.ctrlKey) return
            e.preventDefault()
            zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2)
          }}
        >
          <div className="te-content" style={{ width }}>
            <Ruler len={total} ppb={ppb} onPick={(b) => playFrom(clamp(snapTo(b, snap), 0, len - 0.001))} />
            <div
              ref={lanesRef}
              className="te-lanes"
              style={{ height: Math.max(1, lanes.length) * LANE, '--beat': `${ppb}px`, '--bar': `${ppb * BPB}px`, '--step': `${(snap || 0.25) * ppb}px`, '--lane': `${LANE}px` } as React.CSSProperties}
              onPointerDown={onLanesDown}
              onDoubleClick={onLanesDouble}
              onContextMenu={(e) => e.preventDefault()}
            >
              {p.hits.map((h) => {
                const l = laneOf(h.pad)
                if (l < 0) return null
                const beats = hitBeats(project, p, h)
                const w = Math.max(6, beats * ppb - 1)
                const durSec = beats * bs
                const fi = Math.min(w, secondsToBeats(h.fadeIn ?? 0, bpm) * ppb)
                const fo = Math.min(w, secondsToBeats(h.fadeOut ?? 0, bpm) * ppb)
                const tags = [h.gain ? `${signed(+h.gain.toFixed(1))} dB` : '', h.pitch ? `${signed(h.pitch)} st` : ''].filter(Boolean).join(' · ')
                return (
                  <div
                    key={h.id}
                    className={`te-hit ${sel.has(h.id) ? 'sel' : ''}`}
                    style={{ left: h.beat * ppb, top: l * LANE + 3, width: w, height: LANE - 6, '--c': PAD_COLORS[h.pad], '--s': PAD_STRIPS[h.pad] } as React.CSSProperties}
                    onPointerDown={(e) => onHitDown(e, h)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      pat.removeHits(pid, sel.has(h.id) ? [...sel] : [h.id])
                      setSel(new Set())
                    }}
                    title="Drag to move (up/down = other pad) · right-click to delete"
                  >
                    <HitWave bank={bank} pad={h.pad} pitch={h.pitch ?? 0} ext={h.ext ?? 0} trim={h.trim ?? 0} dur={durSec} gain={h.gain ?? 0} width={w} height={LANE - 6} />
                    <svg className="te-fades" width={w} height={LANE - 6} aria-hidden>
                      {fi > 0 && <polygon points={`0,0 ${fi},0 0,${LANE - 6}`} />}
                      {fo > 0 && <polygon points={`${w - fo},0 ${w},0 ${w},${LANE - 6}`} />}
                      {fi > 0 && <line x1={0} y1={LANE - 6} x2={fi} y2={0} />}
                      {fo > 0 && <line x1={w - fo} y1={0} x2={w} y2={LANE - 6} />}
                    </svg>
                    {tags && w > 50 && <span className="te-tag">{tags}</span>}
                    {adv && <span className="te-edge left" onPointerDown={(e) => onTrimDown(e, h)} title="Drag to trim the start" />}
                    {<span className="te-edge right" onPointerDown={(e) => onLenDown(e, h)} title="Drag to change how long it plays" />}
                    {adv && w > 24 && <span className="te-fade in" style={{ left: Math.min(fi, w - 10) }} onPointerDown={(e) => onFadeDown(e, h, 'fadeIn')} title="Drag to fade in" />}
                    {adv && w > 24 && <span className="te-fade out" style={{ right: Math.min(fo, w - 10) }} onPointerDown={(e) => onFadeDown(e, h, 'fadeOut')} title="Drag to fade out" />}
                  </div>
                )
              })}
              {box && <div className="te-box" style={{ left: box.x0, top: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 }} />}
            </div>
            <div className="te-past" style={{ left: len * ppb }} title="End of the take" />
            <div className="te-cursor" style={{ left: cursor * ppb }} />
            <div className="te-head-line" ref={headRef} />
          </div>
        </div>
      </div>

      {adv && first && (
        <div className="te-inspector">
          <b>{selHits.length === 1 ? 'Hit' : `${selHits.length} hits`}</b>
          <label className="te-field">
            Pad
            <select
              className="select"
              value={selHits.every((h) => h.pad === first.pad) ? first.pad : ''}
              onChange={(e) => {
                const pad = Number(e.target.value)
                update((hits) => {
                  hits.forEach((h) => sel.has(h.id) && setPad(h, pad))
                  dedupe(hits, sel)
                })
                useStore.getState().endGesture()
                if (!lanes.includes(pad)) setExtra((x) => [...x, pad])
              }}
            >
              {!selHits.every((h) => h.pad === first.pad) && <option value="">Mixed</option>}
              {withSound.map((i) => (
                <option key={i} value={i}>
                  {i + 1} · {padName(i)}
                </option>
              ))}
            </select>
          </label>
          <div className="te-slider">
            <Slider label="Volume" min={-24} max={12} step={0.5} value={first.gain ?? 0} unit=" dB" onChange={(gain) => setSelected({ gain: gain || undefined }, 'gain')} onEnd={() => void audition(first)} reset={() => setSelected({ gain: undefined }, 'gain')} title="Louder or quieter, just for this hit" />
          </div>
          <div className="te-slider">
            <Slider label="Pitch" min={-12} max={12} step={1} value={first.pitch ?? 0} onChange={(pitch) => setSelected({ pitch: pitch || undefined }, 'pitch')} onEnd={() => void audition(first)} reset={() => setSelected({ pitch: undefined }, 'pitch')} title="Higher or lower, in piano keys, just for this hit" />
          </div>
          <div className="te-slider">
            <Slider label="Start" min={0} max={Math.max(0.05, beatsToSeconds(padBeats(project, bank, first.pad, first.pitch), bpm) - 0.05)} step={0.005} value={first.trim ?? 0} format={(v) => `${Math.round(v * 1000)} ms`} onChange={(trim) => setSelected({ trim: trim || undefined }, 'trim')} onEnd={() => void audition(first)} reset={() => setSelected({ trim: undefined }, 'trim')} title="Skips the beginning of the sound" />
          </div>
          <div className="te-slider">
            <Slider label="Fade in" min={0} max={0.5} step={0.005} value={first.fadeIn ?? 0} format={(v) => `${Math.round(v * 1000)} ms`} onChange={(fadeIn) => setSelected({ fadeIn: fadeIn || undefined }, 'fadeIn')} onEnd={() => void audition(first)} reset={() => setSelected({ fadeIn: undefined }, 'fadeIn')} />
          </div>
          <div className="te-slider">
            <Slider label="Fade out" min={0} max={1} step={0.005} value={first.fadeOut ?? 0} format={(v) => `${Math.round(v * 1000)} ms`} onChange={(fadeOut) => setSelected({ fadeOut: fadeOut || undefined }, 'fadeOut')} onEnd={() => void audition(first)} reset={() => setSelected({ fadeOut: undefined }, 'fadeOut')} />
          </div>
          <button
            className="btn small"
            onClick={() => {
              setSelected({ gain: undefined, pitch: undefined, trim: undefined, fadeIn: undefined, fadeOut: undefined, length: undefined }, 'reset')
              useStore.getState().endGesture()
            }}
            title="Back to how the hit was recorded (full length, no changes)"
          >
            Reset
          </button>
        </div>
      )}
    </section>
  )
}

function Ruler({ len, ppb, onPick }: { len: number; ppb: number; onPick: (beat: number) => void }) {
  const marks = []
  const every = ppb < 20 ? BPB : 1
  for (let b = 0; b < len; b += every) {
    const bar = b % BPB === 0
    marks.push(
      <span key={b} className={`te-mark ${bar ? 'bar' : ''}`} style={{ left: b * ppb }}>
        {bar ? b / BPB + 1 : ppb >= 40 ? `${Math.floor(b / BPB) + 1}.${(b % BPB) + 1}` : ''}
      </span>,
    )
  }
  return (
    <div
      className="te-ruler"
      onPointerDown={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        onPick((e.clientX - r.left) / ppb)
      }}
      title="Click to play from here"
    >
      {marks}
    </div>
  )
}

// ---------- waveforms ----------
type Wave = { data: Float32Array; sr: number; rate: number }
const waves = new Map<string, Promise<Wave>>()

function waveOf(bank: Id, pad: number, pitch: number, ext: number, sig: string): Promise<Wave> {
  const key = `${sig}|${pitch}|${ext}`
  let w = waves.get(key)
  if (!w) {
    w = getSound(bank, pad, pitch ? { pitch } : undefined, ext).then(({ buffer, rate }) => {
      const n = buffer.length
      const data = new Float32Array(n)
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const d = buffer.getChannelData(c)
        for (let i = 0; i < n; i++) data[i] += d[i] / buffer.numberOfChannels
      }
      return { data, sr: buffer.sampleRate, rate }
    })
    if (waves.size > 120) waves.delete(waves.keys().next().value!)
    waves.set(key, w)
    w.catch(() => waves.delete(key))
  }
  return w
}

function HitWave({ bank, pad, pitch, ext, trim, dur, gain, width, height }: { bank: Id; pad: number; pitch: number; ext: number; trim: number; dur: number; gain: number; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const project = useStore((s) => s.project)
  const rp = bankPads(project, bank)[pad]
  const sig = rp ? JSON.stringify([bank, pad, rp.song.id, rp.cut.start, rp.cut.end, rp.cut.joined, rp.patches, project.bpm]) : ''
  const w = Math.min(4000, Math.ceil(width))

  useEffect(() => {
    if (!sig) return
    let dead = false
    // A short wait, so dragging a hit longer doesn't render every step of the way.
    const t = setTimeout(() => waveOf(bank, pad, pitch, ext, sig).then(
      (wave) => {
        const cv = ref.current
        if (dead || !cv) return
        const dpr = window.devicePixelRatio || 1
        cv.width = w * dpr
        cv.height = height * dpr
        const g = cv.getContext('2d')!
        g.scale(dpr, dpr)
        g.clearRect(0, 0, w, height)
        g.fillStyle = DREAM_CANVAS.wave
        const scale = Math.min(2.5, Math.pow(10, gain / 20))
        const mid = height / 2
        const per = (wave.sr * wave.rate * dur) / w
        const start = trim * wave.sr * wave.rate
        for (let x = 0; x < w; x++) {
          const a = Math.floor(start + x * per)
          const b = Math.min(wave.data.length, Math.floor(start + (x + 1) * per) + 1)
          let mn = 0
          let mx = 0
          for (let i = Math.max(0, a); i < b; i += Math.max(1, Math.floor((b - a) / 64))) {
            const v = wave.data[i]
            if (v < mn) mn = v
            if (v > mx) mx = v
          }
          const top = mid - Math.min(1, mx * scale) * (mid - 2)
          const bot = mid - Math.max(-1, mn * scale) * (mid - 2)
          g.fillRect(x, top, 1, Math.max(1, bot - top))
        }
      },
      () => {},
    ), ext ? 150 : 0)
    return () => {
      dead = true
      clearTimeout(t)
    }
  }, [bank, pad, pitch, ext, trim, dur, gain, w, height, sig])

  return <canvas ref={ref} className="te-wave" style={{ width: w, height }} />
}
