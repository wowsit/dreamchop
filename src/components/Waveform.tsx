import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/plugins/regions'
import { PAD_COLORS, fmtTime, getChops, padCount, useStore, type ChopMode } from '../store'
import { wheelZoom } from '../audio/wheelZoom'
import { detectHits, equalCuts, snapCut, chopsFor } from '../audio/onsets'

/** Recalculate cut points from the current mode and section. */
function autoCut() {
  const { source, zone, chopMode, autoAmount, evenParts, setCuts } = useStore.getState()
  if (!source) return
  if (chopMode === 'auto') setCuts(detectHits(source.buffer, zone.start, zone.end, autoAmount))
  if (chopMode === 'even') setCuts(equalCuts(zone.start, zone.end, evenParts))
}

const MODES: { id: ChopMode; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'even', label: 'Even' },
  { id: 'tap', label: 'Tap' },
]

export function Waveform() {
  const source = useStore((s) => s.source)!
  const zone = useStore((s) => s.zone)
  const cuts = useStore((s) => s.cuts)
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

  useEffect(() => {
    if (!box.current) return
    const reg = RegionsPlugin.create()
    const w = WaveSurfer.create({
      container: box.current,
      height: 128,
      waveColor: '#c9c6d3',
      progressColor: '#26232f',
      cursorColor: '#26232f',
      cursorWidth: 1,
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      normalize: true,
      plugins: [reg],
    })
    ws.current = w
    regions.current = reg
    const zm = wheelZoom(w, box.current)
    setReady(false)

    w.on('ready', () => {
      const z = useStore.getState().zone
      reg.addRegion({ id: 'zone', start: z.start, end: z.end, color: 'rgba(124, 108, 220, 0.10)', drag: true, resize: true })
      setReady(true)
      if (useStore.getState().cuts.length === 0) autoCut()
    })
    w.on('play', () => setPlaying(true))
    w.on('pause', () => setPlaying(false))

    w.on('click', (rx) => {
      const t = rx * w.getDuration()
      const { zone: z, cuts: c, setCuts, source: src } = useStore.getState()
      if (!src || t < z.start || t > z.end) return
      // Land on the real start of the sound (unless snapping is off in Options).
      const at = useStore.getState().options.snap ? snapCut(src.buffer, t) : t
      if (c.some((x) => Math.abs(x - at) < 0.05)) return
      setCuts([...c, at])
    })
    reg.on('region-updated', (r) => {
      const st = useStore.getState()
      if (r.id === 'zone') {
        st.set({ zone: { start: r.start, end: r.end } })
        if (st.chopMode !== 'tap') autoCut()
      } else if (r.id.startsWith('cut-')) {
        st.setCuts(reg.getRegions().filter((x) => x.id.startsWith('cut-')).map((x) => x.start))
      }
    })
    reg.on('region-double-clicked', (r, e) => {
      if (!r.id.startsWith('cut-')) return
      e.stopPropagation()
      const st = useStore.getState()
      st.setCuts(st.cuts.filter((_, i) => `cut-${i}` !== r.id))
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
      label.className = `cut-label ${pad >= 0 && pad === selectedPad ? 'sel' : ''}`
      label.textContent = pad >= 0 ? String(pad + 1) : ''
      if (pad >= 0) label.style.background = PAD_COLORS[pad]
      reg.addRegion({ id: `cut-${i}`, start: t, color: pad >= 0 ? '#26232f' : '#b9b6c4', drag: true, content: label })
    })
  }, [cuts, zone, ready, selectedPad, max])

  useEffect(() => {
    const r = regions.current?.getRegions().find((x) => x.id === 'zone')
    if (r && (Math.abs(r.start - zone.start) > 0.001 || Math.abs(r.end - zone.end) > 0.001)) {
      r.setOptions({ start: zone.start, end: zone.end })
    }
  }, [zone, ready])

  // Zoomed in, the section fills the view so cuts are easy to see and grab.
  useEffect(() => {
    const w = ws.current
    if (!w || !ready || !box.current) return
    const z = useStore.getState().zone
    const len = Math.max(0.5, z.end - z.start)
    if (zoomed) {
      w.zoom(box.current.clientWidth / (len * 1.08))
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
    else w.play(zone.start, zone.end)
  }

  function tap() {
    const w = ws.current
    if (!w) return
    if (!w.isPlaying()) return void w.play(zone.start, zone.end)
    const st = useStore.getState()
    if (!st.source) return
    // People tap a little late: look mostly before the tap for the hit they meant.
    const now = w.getCurrentTime()
    const at = st.options.snap ? snapCut(st.source.buffer, now, 0.18, 0.04) : now
    if (st.cuts.some((x) => Math.abs(x - at) < 0.05)) return
    st.setCuts([...st.cuts, at])
  }

  function setMode(m: ChopMode) {
    set({ chopMode: m })
    if (m === 'tap') set({ cuts: [] })
    else autoCut()
  }

  const inZone = cuts.filter((c) => c >= zone.start && c < zone.end).length
  const count = getChops(cuts, zone, max).length

  return (
    <section className="panel wave-panel">
      <div ref={box} className="wave" />
      <div className="toolbar">
        <button className="icon-btn" onClick={listen} aria-label={playing ? 'Pause' : 'Play section'}>
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <span className="mono muted">
          {fmtTime(zone.start)} – {fmtTime(zone.end)}
        </span>
        <button className="btn ghost" onClick={() => setZoomed(!zoomed)}>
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
          <label className="inline-range" title={`${chopsFor(autoAmount)} chops`}>
            <span className="muted">Fewer</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={autoAmount}
              onChange={(e) => {
                set({ autoAmount: Number(e.target.value) })
                autoCut()
              }}
            />
            <span className="muted">More</span>
          </label>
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
            <button className="btn ghost" onClick={() => set({ cuts: [] })} disabled={!cuts.length}>
              Clear
            </button>
          </>
        )}

        <span className="muted count">
          {count} chop{count === 1 ? '' : 's'}
          {inZone > max ? ` (${inZone - max} unused)` : ''}
        </span>
      </div>
      <p className="hint">{zoomed
          ? `Click to add a cut, drag to move it, double-click to remove it.${useStore.getState().options.snap ? ' Cuts snap to the start of a sound.' : ''}`
          : 'Drag the shaded area to pick a section, then zoom in to chop it. Mouse wheel zooms too.'}</p>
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
