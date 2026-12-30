import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/plugins/regions'
import { DREAM_CANVAS, PAD_COLORS, PAD_STRIPS, currentSong, fmtTime, getChops, padCount, useMedia, useSong, useStore, type ChopMode } from '../store'

/** The current song's section, cut points and audio, read fresh. */
function now() {
  const st = useStore.getState()
  const song = currentSong(st)
  return { st, song, media: song ? st.media[song.id] : undefined, zone: song?.section ?? { start: 0, end: 0 }, cuts: song?.sectionCuts ?? [] }
}
import { maxPps, wheelZoom } from '../audio/wheelZoom'
import { detectHits, equalCuts, snapCut, chopsFor } from '../audio/onsets'
import { zoneWave } from '../ui/wave'
import { Knob } from './Knob'
import { Icon } from './Deck'
import './Waveform.css'

/** Recalculate cut points from the current mode and section. */
function autoCut() {
  const { st, media, zone } = now()
  if (!media) return
  if (st.chopMode === 'auto') st.setSectionCuts(detectHits(media.buffer, zone.start, zone.end, st.autoAmount))
  if (st.chopMode === 'even') st.setSectionCuts(equalCuts(zone.start, zone.end, st.evenParts))
}

/** Cuts never sit closer than this to each other or to the section's edges (so nothing gets stuck). */
const GAP = 0.02
/** The section can't be squeezed shorter than this. */
const MIN_ZONE = 0.25

/** Keep a cut inside the section and off its edges. */
const clampCut = (t: number, z: { start: number; end: number }) => Math.max(z.start + GAP, Math.min(z.end - GAP, t))

const MODES: { id: ChopMode; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'even', label: 'Even' },
  { id: 'tap', label: 'Tap' },
]

export function Waveform() {
  const source = useMedia()!
  const song = useSong()!
  const zone = song.section
  const cuts = song.sectionCuts
  const chopMode = useStore((s) => s.chopMode)
  const autoAmount = useStore((s) => s.autoAmount)
  const evenParts = useStore((s) => s.evenParts)
  const selectedPad = useStore((s) => s.selectedPad)
  const layout = useStore((s) => s.options.layout)
  const max = padCount(layout)
  const set = useStore((s) => s.set)

  const box = useRef<HTMLDivElement>(null)
  const ws = useRef<WaveSurfer | null>(null)
  const regions = useRef<ReturnType<typeof RegionsPlugin.create> | null>(null)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [zoomed, setZoomed] = useState(true)
  /** The cut you clicked (arrows move it, Delete removes it). */
  const [picked, setPicked] = useState<number | null>(null)
  const pickedRef = useRef<number | null>(null)
  pickedRef.current = picked
  const [loop, setLoop] = useState(false)
  const loopRef = useRef(false)
  loopRef.current = loop

  useEffect(() => {
    if (!box.current) return
    const reg = RegionsPlugin.create()
    const w = WaveSurfer.create({
      container: box.current,
      height: 128,
      waveColor: DREAM_CANVAS.waveQuiet,
      progressColor: 'transparent',
      cursorColor: DREAM_CANVAS.ink,
      cursorWidth: 2,
      normalize: true,
      // Filled and mirrored: ink inside the section, quiet lavender outside.
      renderFunction: zoneWave(() => now().media?.buffer, () => now().zone, () => DREAM_CANVAS.lane),
      plugins: [reg],
    })
    ws.current = w
    regions.current = reg
    const zm = wheelZoom(w, box.current)
    setReady(false)

    w.on('ready', () => {
      const z = now().zone
      reg.addRegion({ id: 'zone', start: z.start, end: z.end, color: 'transparent', drag: true, resize: true, minLength: MIN_ZONE })
      setReady(true)
      if (now().cuts.length === 0) autoCut()
    })
    w.on('play', () => setPlaying(true))
    w.on('pause', () => setPlaying(false))
    // Looping: back to the section's start when it reaches the end.
    w.on('timeupdate', (t) => {
      const z = now().zone
      if (loopRef.current && w.isPlaying() && t >= z.end) w.setTime(z.start)
    })

    // A click only moves the cursor; a double-click adds a cut there.
    w.on('click', () => setPicked(null))
    w.on('dblclick', (rx) => {
      const t = rx * w.getDuration()
      const { zone: z, cuts: c, st: store, media: src } = now()
      const setCuts = store.setSectionCuts
      if (!src || t < z.start || t > z.end) return
      // Land on the real start of the sound (unless snapping is off in Options).
      const at = useStore.getState().options.snap ? snapCut(src.buffer, t) : t
      const cut = clampCut(at, z)
      if (c.some((x) => Math.abs(x - cut) < 0.05)) return
      setCuts([...c, cut])
      setPicked(cut)
    })
    reg.on('region-updated', (r) => {
      const st = useStore.getState()
      if (r.id === 'zone') {
        const d = w.getDuration()
        const start = Math.max(0, Math.min(r.start, d - MIN_ZONE))
        const end = Math.min(d, Math.max(r.end, start + MIN_ZONE))
        st.setSection({ start, end })
        if (st.chopMode !== 'tap') autoCut()
        else st.setSectionCuts(now().cuts.map((x) => clampCut(x, { start, end })))
        // Dragged out of sight: bring it back into view.
        const pps = w.options.minPxPerSec || (box.current?.clientWidth ?? 1) / d
        const left = w.getScroll() / pps
        const right = left + (box.current?.clientWidth ?? 0) / pps
        if (end < left || start > right) w.setScrollTime(Math.max(0, start - 0.2))
      } else if (r.id.startsWith('cut-')) {
        const z = now().zone
        const t = clampCut(r.start, z)
        if (Math.abs(t - r.start) > 1e-4) r.setOptions({ start: t })
        st.setSectionCuts(reg.getRegions().filter((x) => x.id.startsWith('cut-')).map((x) => clampCut(x.start, z)))
        setPicked(t)
      }
    })
    reg.on('region-clicked', (r, e) => {
      if (!r.id.startsWith('cut-')) return
      e.stopPropagation()
      setPicked(r.start)
    })
    reg.on('region-double-clicked', (r, e) => {
      if (!r.id.startsWith('cut-')) return
      e.stopPropagation()
      const { st, cuts: c } = now()
      st.setSectionCuts(c.filter((_, i) => `cut-${i}` !== r.id))
      setPicked(null)
    })

    w.loadBlob(source.blob).catch(() => {})
    return () => {
      zm.destroy()
      w.destroy()
      ws.current = null
      regions.current = null
    }
  }, [source])

  // Draw cut markers, numbered by pad.
  useEffect(() => {
    const reg = regions.current
    if (!reg || !ready) return
    reg.getRegions().filter((r) => r.id.startsWith('cut-')).forEach((r) => r.remove())
    const starts = getChops(cuts, zone, max).map((c) => c.start)
    cuts.forEach((t, i) => {
      const pad = starts.indexOf(t)
      const label = document.createElement('span')
      label.className = `cut-label ${pad >= 0 && pad === selectedPad ? 'sel' : ''} ${picked !== null && Math.abs(t - picked) < 1e-4 ? 'picked' : ''}`
      label.textContent = pad >= 0 ? String(pad + 1) : ''
      // The labels live inside wavesurfer's shadow DOM, so page styles can't reach them.
      const on = picked !== null && Math.abs(t - picked) < 1e-4
      Object.assign(label.style, {
        display: pad >= 0 ? 'inline-block' : 'none',
        margin: '3px 0 0 3px',
        minWidth: '16px',
        height: '16px',
        padding: '0 4px',
        boxSizing: 'border-box',
        border: `1px solid ${DREAM_CANVAS.ink}`,
        borderRadius: '4px',
        font: "700 10px/14px Orbitron, 'M PLUS Rounded 1c', sans-serif",
        textAlign: 'center',
        color: DREAM_CANVAS.ink,
        background: pad >= 0 ? PAD_COLORS[pad] : '',
        outline: on || (pad >= 0 && pad === selectedPad) ? `2px solid ${DREAM_CANVAS.select}` : '',
        outlineOffset: '1px',
      })
      reg.addRegion({ id: `cut-${i}`, start: t, color: pad >= 0 ? PAD_STRIPS[pad] : DREAM_CANVAS.waveQuiet, drag: true, content: label })
    })
  }, [cuts, zone, ready, selectedPad, max, picked])

  useEffect(() => {
    const r = regions.current?.getRegions().find((x) => x.id === 'zone')
    if (r && (Math.abs(r.start - zone.start) > 0.001 || Math.abs(r.end - zone.end) > 0.001)) {
      r.setOptions({ start: zone.start, end: zone.end })
    }
    // The section's part of the wave turns ink.
    if (ready) ws.current?.setOptions({})
  }, [zone, ready])

  // In a moved box, the waveform grows with the box.
  useEffect(() => {
    const w = ws.current
    const sec = box.current?.closest('.wave-panel') as HTMLElement | null
    if (!w || !ready || !sec) return
    const fit = () => {
      const inWindow = !!sec.closest('.dd-body')
      const body = sec.parentElement as HTMLElement
      // Room taken by everything else: the toolbar, the panel's padding and the cut labels above the wave.
      const extra = ((sec.querySelector('.toolbar') as HTMLElement | null)?.offsetHeight ?? 40) + 12 + 24
      const h = inWindow ? Math.max(80, Math.min(700, body.clientHeight - extra - 4)) : 128
      if (Math.abs((w.options.height as number) - h) > 2) w.setOptions({ height: h })
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(sec.parentElement!)
    return () => ro.disconnect()
  }, [ready])

  // Zoomed in, the section fills the view so cuts are easy to see and grab.
  useEffect(() => {
    const w = ws.current
    // A new song may still be loading: zooming before its audio is in throws.
    if (!w || !ready || !box.current || !w.getDuration()) return
    const z = now().zone
    const len = Math.max(0.5, z.end - z.start)
    if (zoomed) {
      w.zoom(Math.min(maxPps(w.getDuration()), box.current.clientWidth / (len * 1.08)))
      w.setScrollTime(Math.max(0, z.start - len * 0.04))
    } else w.zoom(0)
  }, [zoomed, ready, source])

  // In Tap mode the space bar drops a cut at the playhead.
  useEffect(() => {
    if (chopMode !== 'tap') return
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || (e.target as HTMLElement).tagName === 'INPUT') return
      e.preventDefault()
      e.stopImmediatePropagation()
      tap()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  function listen() {
    const w = ws.current
    if (!w) return
    if (w.isPlaying()) w.pause()
    else if (loop) {
      const t = w.getCurrentTime()
      w.play(t >= zone.start && t < zone.end - 0.01 ? t : zone.start)
    } else w.play(zone.start, zone.end)
  }

  /**
   * Keys while the track is focused (click it):
   * ← / → pick the previous / next cut, or move the picked one (Shift: bigger steps);
   * Delete removes it, Esc lets go, L loops, Home shows the whole song, End zooms to the section.
   */
  function onKey(e: React.KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input, select, textarea')) return
    const w = ws.current
    if (!w) return
    const { st, cuts: c, zone: z } = now()
    const sorted = [...c].sort((a, b) => a - b)
    const k = e.key
    const mine = ['ArrowLeft', 'ArrowRight', 'Escape', 'Home', 'End'].includes(k) || (k.toLowerCase() === 'l' && !e.ctrlKey && !e.metaKey) || ((k === 'Delete' || k === 'Backspace') && pickedRef.current !== null)
    if (mine) e.stopPropagation()
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      e.preventDefault()
      const dir = k === 'ArrowRight' ? 1 : -1
      const p = pickedRef.current
      if (p === null || e.altKey) {
        // Jump to the next cut from the picked one or the cursor.
        const from = p ?? w.getCurrentTime()
        const next = dir > 0 ? sorted.find((x) => x > from + 1e-4) : [...sorted].reverse().find((x) => x < from - 1e-4)
        if (next !== undefined) {
          setPicked(next)
          if (!w.isPlaying()) w.setTime(next)
        }
        return
      }
      // Move it: one pixel at this zoom (Shift: ten), never past its neighbours or the section's edges.
      const pps = w.options.minPxPerSec || (box.current?.clientWidth ?? 1) / w.getDuration()
      const step = (e.shiftKey ? 10 : 1) / pps
      const i = sorted.findIndex((x) => Math.abs(x - p) < 1e-4)
      if (i < 0) return setPicked(null)
      const lo = Math.max(z.start + GAP, (sorted[i - 1] ?? -Infinity) + GAP)
      const hi = Math.min(z.end - GAP, (sorted[i + 1] ?? Infinity) - GAP)
      const t = Math.max(lo, Math.min(hi, p + dir * step))
      st.setSectionCuts(c.map((x) => (Math.abs(x - p) < 1e-4 ? t : x)))
      setPicked(t)
      if (!w.isPlaying()) w.setTime(t)
    } else if ((k === 'Delete' || k === 'Backspace') && pickedRef.current !== null) {
      e.preventDefault()
      const p = pickedRef.current
      st.setSectionCuts(c.filter((x) => Math.abs(x - p) >= 1e-4))
      setPicked(null)
    } else if (k === 'Escape') setPicked(null)
    else if (k.toLowerCase() === 'l' && !e.ctrlKey && !e.metaKey) setLoop(!loop)
    else if (k === 'Home') {
      e.preventDefault()
      setZoomed(false)
    } else if (k === 'End') {
      e.preventDefault()
      if (zoomed) setZoomed(false)
      requestAnimationFrame(() => setZoomed(true))
    }
  }

  function tap() {
    const w = ws.current
    if (!w) return
    if (!w.isPlaying()) return void w.play(zone.start, zone.end)
    const { st, media, cuts: c } = now()
    if (!media) return
    // People tap a little late: look mostly before the tap for the hit they meant.
    const t = w.getCurrentTime()
    const at = st.options.snap ? snapCut(media.buffer, t, 0.18, 0.04) : t
    if (c.some((x) => Math.abs(x - at) < 0.05)) return
    st.setSectionCuts([...c, at])
  }

  function setMode(m: ChopMode) {
    set({ chopMode: m })
    if (m === 'tap') useStore.getState().setSectionCuts([])
    else autoCut()
  }

  const inZone = cuts.filter((c) => c >= zone.start && c < zone.end).length
  const count = getChops(cuts, zone, max).length

  return (
    <section className="panel wave-panel" tabIndex={-1} onKeyDown={onKey} onPointerDown={(e) => !(e.target as HTMLElement).closest('input, select, button') && e.currentTarget.focus({ preventScroll: true })}>
      <div ref={box} className="wave" title="Click: move the cursor · Double-click: add a cut · Click a cut, then ← → to move it, Delete to remove it" />
      <div className="toolbar">
        <button className="icon-btn" onClick={listen} aria-label={playing ? 'Pause' : 'Play section'}>
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button className={`btn small wave-loop ${loop ? 'on' : ''}`} onClick={() => setLoop(!loop)} aria-pressed={loop} aria-label="Loop the section" title="Loop the section while you edit (L)">
          <Icon d="M3 7a4 4 0 0 1 4-4h5M10 1l2 2-2 2M13 9a4 4 0 0 1-4 4H4M6 15l-2-2 2-2" />
        </button>
        <span className="mono wave-time">
          {fmtTime(zone.start)} – {fmtTime(zone.end)}
        </span>
        <button className="btn" onClick={() => setZoomed(!zoomed)} title={zoomed ? 'Show the whole song (Home)' : 'Zoom to the section (End)'}>
          {zoomed ? 'Whole song' : 'Zoom to section'}
        </button>

        <div className="spacer" />

        <div className="segmented" role="tablist">
          {MODES.map((m) => (
            <button key={m.id} className={chopMode === m.id ? 'on' : ''} onClick={() => setMode(m.id)}>
              {m.label}
            </button>
          ))}
        </div>

        {chopMode === 'auto' && (
          <div className="wave-amount">
            <Knob
              label="Chops"
              size={30}
              min={0}
              max={1}
              step={0.01}
              def={0.5}
              value={autoAmount}
              title="Fewer or more chops"
              format={(v) => String(chopsFor(v))}
              onChange={(v) => {
                set({ autoAmount: v })
                autoCut()
              }}
            />
          </div>
        )}
        {chopMode === 'even' && (
          <div className="segmented small">
            {[4, 8, 16].map((n) => (
              <button
                key={n}
                className={evenParts === n ? 'on' : ''}
                onClick={() => {
                  set({ evenParts: n })
                  autoCut()
                }}
              >
                {n}
              </button>
            ))}
          </div>
        )}
        {chopMode === 'tap' && (
          <>
            <button className="btn" onClick={tap}>
              {playing ? 'Tap (space)' : 'Start'}
            </button>
            <button className="btn" onClick={() => useStore.getState().setSectionCuts([])} disabled={!cuts.length}>
              Clear
            </button>
          </>
        )}

        <span className="mono count">
          {count} chop{count === 1 ? '' : 's'}
          {inZone > max ? ` (${inZone - max} unused)` : ''}
        </span>
      </div>
    </section>
  )
}

export const PlayIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
    <path d="M2 1.2v9.6L10.4 6z" fill="currentColor" />
  </svg>
)
export const PauseIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
    <path d="M2 1h3v10H2zM7 1h3v10H7z" fill="currentColor" />
  </svg>
)
export const StopIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
    <path d="M2 2h8v8H2z" fill="currentColor" />
  </svg>
)
