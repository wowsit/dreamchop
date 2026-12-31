import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin, { type Region } from 'wavesurfer.js/plugins/regions'
import { DREAM_CANVAS, PAD_COLORS, currentSong, fmtTime, useMedia, useSong, useStore } from '../store'

type Chop = { start: number; end: number }
import { detectHits, snapCut } from '../audio/onsets'
import { hit } from '../audio/engine'
import { FINE_PX_PER_SEC, wheelZoom } from '../audio/wheelZoom'
import { PauseIcon, PlayIcon } from '../ui/icons'
import * as Tone from 'tone'
import { combine, secondsToBeats, soundSeconds } from '../project/sound'
import { renderSound } from '../audio/renderSound'
import { getMaster, stopAllPads, wake } from '../audio/engine'
import { zoneWave } from '../ui/wave'
import { Knob } from './Knob'
import './Picker.css'

/** Lengths the − / + buttons step through, in beats. */
const LENGTHS = [0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64]
const fmtBeats = (b: number) => {
  if (b >= 4 && Math.abs(b / 4 - Math.round(b / 4)) < 0.01) return `${Math.round(b / 4)} bar${Math.round(b / 4) === 1 ? '' : 's'}`
  return `${+b.toFixed(2)} beat${Math.abs(b - 1) < 0.01 ? '' : 's'}`
}

const BAR_CSS = `.bar-grid { position: absolute; inset: 0; pointer-events: none; z-index: 4; }
.bar-grid.beats { background: repeating-linear-gradient(to right, #3A2A5E12 0 1px, transparent 1px var(--beat)); background-position-x: var(--phase); }
.bar-line { position: absolute; top: 0; bottom: 0; width: 0; border-left: 1px solid #3A2A5E24; font-size: 0; }
.bar-line.labeled { border-left-color: #B9A2DB; font: 700 10px/16px Orbitron, 'M PLUS Rounded 1c', sans-serif; color: #3A2A5E; padding-left: 3px; }`

/** Bar lines (with numbers) over the waveform, lined up with the song's first hit. */
/** Where the song's first hit is (looked up once per song, it takes a moment). */
const firstHits = new WeakMap<AudioBuffer, number>()
function firstHit(buffer: AudioBuffer) {
  let t = firstHits.get(buffer)
  if (t === undefined) {
    t = detectHits(buffer, 0, Math.min(20, buffer.duration), 0.5).find((h) => h > 0.05) ?? 0
    firstHits.set(buffer, t)
  }
  return t
}

function drawBars(wrapper: HTMLElement, buffer: AudioBuffer, bpm: number) {
  const beat = 60 / bpm
  const phase = firstHit(buffer) % (beat * 4)
  const dur = buffer.duration
  const g = document.createElement('div')
  g.className = 'bar-grid'
  const bars = Math.floor((dur - phase) / (beat * 4)) + 1
  g.dataset.bars = String(bars)
  g.dataset.phase = String(phase)
  g.style.setProperty('--beat', `${(beat / dur) * 100}%`)
  g.style.setProperty('--phase', `${(phase / dur) * 100}%`)
  for (let i = 0; i < bars; i++) {
    const t = phase + i * beat * 4
    const el = document.createElement('div')
    el.className = 'bar-line'
    el.dataset.bar = String(i + 1)
    el.style.left = `${(t / dur) * 100}%`
    el.textContent = String(i + 1)
    g.appendChild(el)
  }
  wrapper.appendChild(g)
  // The waveform lives in a shadow DOM, so the grid brings its own styles.
  const root = wrapper.getRootNode()
  if (root instanceof ShadowRoot && !root.querySelector('style[data-bars]')) {
    const st = document.createElement('style')
    st.dataset.bars = ''
    st.textContent = BAR_CSS
    root.appendChild(st)
  }
  return g
}

/**
 * The big song view for one pad: click to listen from anywhere, drag to select
 * the part this pad should play, then "Use for pad N".
 */
export function Picker() {
  const pad = useStore((s) => s.picking)!
  const song = useSong()!
  const source = useMedia()!
  const box = useRef<HTMLDivElement>(null)
  const ws = useRef<WaveSurfer | null>(null)
  const sel = useRef<Region | null>(null)
  const zoomer = useRef<ReturnType<typeof wheelZoom> | null>(null)
  const [range, setRange] = useState<Chop | null>(() => {
    const c = currentSong(useStore.getState())?.pads[pad]
    return c && !c.joined ? { start: c.start, end: c.end } : null
  })
  const [playing, setPlaying] = useState(false)
  const [lenPlaying, setLenPlaying] = useState(false)
  const [zoom, setZoom] = useState(1) // 1 = whole song fits
  /** Pixels per second and scroll of the waveform, so the flags can follow it. */
  const [view, setView] = useState({ pps: 0, scroll: 0 })
  const rangeRef = useRef(range)
  rangeRef.current = range
  /**
   * How the lines work together while listening:
   * - green = the part's start, orange = its end, yellow = repeat point, black = where you are.
   * - Space plays from the yellow line if there is one, otherwise from the black line.
   * - Playing from anywhere before the orange end: on reaching it, it jumps back to green and loops.
   *   Playing from after the orange end just plays on.
   * - Space again stops; with a yellow line the black line goes back to it.
   * - Clicking while playing jumps there and keeps going (the same loop rule applies from there).
   * - Moving an edge while playing takes effect right away.
   */
  const looping = useRef(false)
  /** Listening speed (1 = normal). Only for listening here; the pad isn't changed. */
  const [speed, setSpeed] = useState(1)
  const od = useStore((s) => s.options.overdrive)
  /** Repeat point (set with a right click): Space always goes back to it. */
  const [mark, setMark] = useState<number | null>(null)
  const markRef = useRef(mark)
  markRef.current = mark
  /** Moves the part's edges (used by the strips above and below the waveform). */
  const setEdges = useRef<(start: number, end: number) => void>(() => {})
  /** The bar lines drawn over the waveform. */
  const gridEl = useRef<HTMLDivElement | null>(null)
  const project = useStore((s) => s.project)
  // Length the part should play for, in beats of the project tempo (null = as it is).
  const [lengthTo, setLengthTo] = useState<number | null>(() => {
    const c = currentSong(useStore.getState())?.pads[pad]
    if (!c || c.joined || !c.sound.stretch || c.sound.stretch === 1) return null
    return secondsToBeats(soundSeconds(c.end - c.start, combine(song.sound, c.sound), song.bpm, project.bpm), project.bpm)
  })

  // The part's piece of the wave turns ink on the pad's color.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (ws.current?.getDuration()) ws.current.setOptions({})
    })
    return () => cancelAnimationFrame(id)
  }, [range])

  // Opening the song view silences the pad that was playing.
  useEffect(() => stopAllPads(), [])

  useEffect(() => {
    if (!box.current) return
    const reg = RegionsPlugin.create()
    const w = WaveSurfer.create({
      container: box.current,
      height: 220,
      waveColor: DREAM_CANVAS.waveQuiet,
      progressColor: 'transparent',
      cursorColor: DREAM_CANVAS.ink,
      cursorWidth: 2,
      // Filled and mirrored: ink on the pad's color inside the part, quiet lavender outside.
      renderFunction: zoneWave(() => source.buffer, () => rangeRef.current, () => PAD_COLORS[pad]),
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      normalize: true,
      autoScroll: true,
      plugins: [reg],
    })
    ws.current = w
    const zm = wheelZoom(
      w,
      box.current,
      (f) => {
        setZoom(f)
        measure()
      },
      { leftPan: true },
    )
    const el = box.current
    const measure = () => {
      const d = w.getDuration()
      if (!d) return
      setView({ pps: w.options.minPxPerSec || el.clientWidth / d, scroll: w.getScroll() })
    }
    w.on('scroll', measure)
    w.on('zoom', measure)
    w.on('redraw', measure)
    w.on('ready', measure)
    zoomer.current = zm

    // A new selection snaps to the nearest sound start; dragging an edge only nudges it
    // when a sound starts right there, so small moves stay small.
    const spotlight = (r: Region) => {
      const e = r.element
      if (!e) return
      e.style.outline = 'none'
      e.style.zIndex = '2'
    }
    const take = (r: Region, fine = false) => {
      spotlight(r)
      let { start, end } = r
      const deep = (w.options.minPxPerSec || 0) >= FINE_PX_PER_SEC
      if (useStore.getState().options.snap && !deep) {
        const win = fine ? 0.02 : 0.08
        const s = snapCut(source.buffer, start, win, win)
        const e = snapCut(source.buffer, end, win, win)
        if (e - s > 0.05) {
          start = s
          end = e
        }
      }
      r.setOptions({ start, end })
      setRange({ start, end })
      // Nothing starts by itself: Space plays. The cursor waits at the start of the part.
      if (!w.isPlaying()) w.setTime(start)
    }

    w.on('ready', () => {
      if (song.bpm) gridEl.current = drawBars(w.getWrapper(), source.buffer, song.bpm)
      const picks = currentSong(useStore.getState())?.pads ?? []
      // Other pads' parts, faintly, so you can see what you already took.
      picks.forEach((p, j) => {
        if (!p || j === pad) return
        const label = document.createElement('span')
        label.className = 'pick-label'
        label.textContent = String(j + 1)
        const r = reg.addRegion({ id: `other-${j}`, start: p.start, end: p.end, color: `${PAD_COLORS[j]}40`, drag: false, resize: false, content: label })
        if (r.element) r.element.style.pointerEvents = 'none'
      })
      const mine = picks[pad]
      if (mine) {
        sel.current = reg.addRegion({ id: 'sel', start: mine.start, end: mine.end, color: 'transparent', drag: false })
        spotlight(sel.current)
        // The whole part in view, big enough to edit without zooming first.
        zm.fitRange(mine.start, mine.end)
        w.setTime(mine.start)
      }
      // Dragging the waveform scrolls it; a new part is made with the strips above and below.
    })
    reg.on('region-created', (r) => {
      if (r.id.startsWith('other-') || r.id === 'sel') return
      if (sel.current && sel.current !== r) sel.current.remove()
      sel.current = r
      take(r)
    })
    reg.on('region-updated', (r) => r === sel.current && take(r, true))
    // A click only moves the black line (Space plays from there); while playing it jumps there.
    w.on('interaction', (t) => {
      const r = rangeRef.current
      looping.current = !!r && t < r.end - 0.005
    })
    // The loop: at the orange end, back to green (always the current edges). Checked every few
    // milliseconds, not only once per screen frame, so it jumps right at the end.
    const loopCheck = () => {
      const r = rangeRef.current
      if (!looping.current || !r || !w.isPlaying()) return
      if (w.getCurrentTime() >= r.end) w.setTime(r.start)
    }
    w.on('timeupdate', loopCheck)
    const loopTimer = setInterval(loopCheck, 5)
    // Fine stage: a smooth waveform instead of bars, so the exact wave shows.
    w.on('zoom', (pps) => {
      const deep = pps >= FINE_PX_PER_SEC
      if (deep !== (w.options.barWidth === 0)) w.setOptions(deep ? { barWidth: 0, barGap: 0, barRadius: 0 } : { barWidth: 2, barGap: 1, barRadius: 2 })
    })
    w.on('play', () => setPlaying(true))
    // A part that ends at the very end of the song: the song finishing counts as reaching orange.
    w.on('finish', () => {
      const r = rangeRef.current
      if (looping.current && r) w.play(r.start).then(() => (looping.current = true))
    })
    w.on('pause', () => {
      if (looping.current && w.getCurrentTime() >= w.getDuration() - 0.01) return // looping on (handled above)
      looping.current = false
      setPlaying(false)
    })

    // The song is already decoded: hand its samples over so nothing is decoded again.
    const b = source.buffer
    const channels = Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, c) => b.getChannelData(c))
    setEdges.current = (start, end) => {
      if (end - start < 0.02) return
      if (!sel.current) sel.current = reg.addRegion({ id: 'sel', start, end, color: 'transparent', drag: false })
      else sel.current.setOptions({ start, end })
      spotlight(sel.current)
      setRange({ start, end })
      if (!w.isPlaying()) w.setTime(start)
    }

    // Right click: set the repeat point there (right click on it again removes it).
    const onMenu = (e: MouseEvent) => {
      e.preventDefault()
      const d = w.getDuration()
      if (!d) return
      const pps = w.options.minPxPerSec || el.clientWidth / d
      const t = Math.max(0, Math.min(d, (e.clientX - el.getBoundingClientRect().left + w.getScroll()) / pps))
      const m = markRef.current
      setMark(m !== null && Math.abs(m - t) * pps < 8 ? null : t)
      if (!w.isPlaying()) w.setTime(t)
    }
    el.addEventListener('contextmenu', onMenu)

    w.loadBlob(source.blob, channels, b.duration).catch(() => {})
    return () => {
      clearInterval(loopTimer)
      el.removeEventListener('contextmenu', onMenu)
      zm.destroy()
      w.destroy()
      ws.current = null
      zoomer.current = null
      sel.current = null
      gridEl.current = null
    }
  }, [source, pad])

  // Bar numbers: fewer of them when zoomed out, so they never crowd.
  useEffect(() => {
    const g = gridEl.current
    if (!g || !song.bpm) return
    const total = Number(g.dataset.bars)
    const pxPerBar = g.getBoundingClientRect().width / Math.max(1, total)
    const every = [1, 2, 4, 8, 16, 32, 64].find((n) => n * pxPerBar >= 30) ?? 64
    g.style.setProperty('--every', String(every))
    g.classList.toggle('beats', pxPerBar / 4 >= 7)
    for (const el of g.children) {
      const bar = Number((el as HTMLElement).dataset.bar)
      ;(el as HTMLElement).style.display = (bar - 1) % every === 0 || pxPerBar >= 6 ? '' : 'none'
      el.classList.toggle('labeled', (bar - 1) % every === 0)
    }
  }, [zoom, song.bpm, range, view.pps])

  function zoomButton(z: number) {
    const r = rangeRef.current
    if (r && z > 1) zoomer.current?.zoomAt(z, r.start)
    else zoomer.current?.zoomTo(z)
  }

  function close() {
    looping.current = false
    ws.current?.pause()
    useStore.getState().set({ picking: null })
  }
  function confirm() {
    const r = rangeRef.current
    if (!r) return
    const st = useStore.getState()
    const old = currentSong(st)?.pads[pad]
    const sound = { ...(old?.sound ?? {}) }
    delete sound.stretch
    const st2 = stretchFor(r, sound)
    if (st2 !== 1) sound.stretch = st2
    st.setPad(pad, { start: r.start, end: r.end, sound, name: old?.name })
    st.set({ picking: null, selectedPad: pad, editing: { level: 'cut', pad } })
    setTimeout(() => hit(song.id, pad), 30)
  }
  const advanced = useStore((s) => s.options.advanced)

  /** How long the part plays as it is (beats, project tempo), without any length change of its own. */
  function naturalBeats(r: Chop, sound = currentSong(useStore.getState())?.pads[pad]?.sound ?? {}) {
    const { stretch, ...rest } = sound
    void stretch
    return secondsToBeats(soundSeconds(r.end - r.start, combine(song.sound, rest), song.bpm, project.bpm), project.bpm)
  }
  /** The stretch that makes the part last lengthTo beats. */
  function stretchFor(r: Chop, sound: object) {
    if (lengthTo === null) return 1
    const n = naturalBeats(r, sound)
    return n > 0 ? lengthTo / n : 1
  }
  function stepLength(dir: 1 | -1) {
    const r = rangeRef.current
    if (!r) return
    const cur = lengthTo ?? naturalBeats(r)
    const next = dir > 0 ? LENGTHS.find((x) => x > cur + 1e-3) : [...LENGTHS].reverse().find((x) => x < cur - 1e-3)
    if (next !== undefined) setLengthTo(next)
  }
  /** Hear the part at the new length (the waveform above always plays it as it is). */
  /** The "hear it at this length" sound: only ever one at a time. */
  const lenPlayer = useRef<Tone.Player | null>(null)
  const lenRun = useRef(0)
  function stopLength() {
    lenRun.current++
    const pl = lenPlayer.current
    lenPlayer.current = null
    if (pl) {
      pl.onstop = () => {}
      try {
        pl.stop()
      } catch {
        /* not started */
      }
      pl.dispose()
    }
    setLenPlaying(false)
  }
  useEffect(() => stopLength, [])
  async function hearLength() {
    const r = rangeRef.current
    if (!r) return
    // Pressed while it plays: stop.
    if (lenPlayer.current) return stopLength()
    stopLength()
    const run = lenRun.current
    ws.current?.pause()
    looping.current = false
    const old = currentSong(useStore.getState())?.pads[pad]?.sound ?? {}
    const sound = combine(song.sound, { ...old, stretch: stretchFor(r, old) })
    await wake()
    const out = await renderSound(source.buffer, r, sound, song.bpm, project.bpm)
    if (run !== lenRun.current) return // pressed again (or something else played) meanwhile
    const pl = new Tone.Player(out.buffer).connect(getMaster().input)
    pl.playbackRate = out.rate
    pl.volume.value = sound.gain
    pl.onstop = () => {
      if (lenPlayer.current === pl) stopLength()
    }
    lenPlayer.current = pl
    setLenPlaying(true)
    pl.start()
  }

  function moveSelection(f: (t: number) => number) {
    const r = rangeRef.current
    if (!r) return
    const dur = source.buffer.duration
    let start = Math.max(0, Math.min(dur, f(r.start)))
    let end = Math.max(0, Math.min(dur, f(r.end)))
    if (end - start < 0.05) {
      start = r.start
      end = r.end
    }
    sel.current?.setOptions({ start, end })
    setRange({ start, end })
  }
  function snapToBeats() {
    if (!song.bpm) return
    const beat = 60 / song.bpm
    const phase = firstHit(source.buffer) % beat
    moveSelection((t) => phase + Math.round((t - phase) / beat) * beat)
  }
  function fitToSounds() {
    moveSelection((t) => snapCut(source.buffer, t, 0.15, 0.15))
  }
  function listen() {
    const w = ws.current
    if (!w) return
    stopLength()
    const m = markRef.current
    if (w.isPlaying()) {
      looping.current = false
      w.pause()
      // Back to the repeat point, ready for the next go.
      if (m !== null) w.setTime(m)
      return
    }
    if (m !== null) w.setTime(m)
    const r = rangeRef.current
    const t = w.getCurrentTime()
    w.play(t).then(() => {
      looping.current = !!r && t < r.end - 0.005
    })
  }

  useEffect(() => {
    ws.current?.setPlaybackRate(speed, true)
  }, [speed, source, pad])

  // Space listens, Enter keeps it, Esc closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur()
        listen()
      }
      else if (e.key === 'Enter') confirm()
      else if (e.key === 'Escape') close()
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    // Space also "clicks" the button last pressed when the key comes up (Firefox): stop that.
    const onUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onUp, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onUp, true)
    }
  })

  /** Drag the yellow line along the song. */
  function onMarkDown(e: React.PointerEvent) {
    const w = ws.current
    const el = box.current
    if (!w || !el || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const d = w.getDuration()
    const move = (ev: PointerEvent) => {
      const pps = w.options.minPxPerSec || el.clientWidth / d
      const t = Math.max(0, Math.min(d, (ev.clientX - el.getBoundingClientRect().left + w.getScroll()) / pps))
      setMark(t)
      if (!w.isPlaying()) w.setTime(t)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** Top strip moves the start (green), bottom strip the end (orange); drag along to keep moving it. */
  function onStrip(e: React.PointerEvent, which: 'start' | 'end') {
    const w = ws.current
    const el = box.current
    if (!w || !el || e.button !== 0) return
    e.preventDefault()
    const d = w.getDuration()
    const at = (x: number) => {
      const pps = w.options.minPxPerSec || el.clientWidth / d
      return Math.max(0, Math.min(d, (x - el.getBoundingClientRect().left + w.getScroll()) / pps))
    }
    const apply = (x: number) => {
      let t = at(x)
      // On the yellow line: exactly there.
      const m = markRef.current
      const pps = w.options.minPxPerSec || el.clientWidth / d
      if (m !== null && Math.abs(m - t) * pps < 8) t = m
      const r = rangeRef.current
      if (which === 'start') setEdges.current(t, r && r.end > t + 0.02 ? r.end : Math.min(d, t + 2))
      else setEdges.current(r && r.start < t - 0.02 ? r.start : Math.max(0, t - 2), t)
    }
    apply(e.clientX)
    const move = (ev: PointerEvent) => apply(ev.clientX)
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // When the part is narrow on screen, the flags hang outward so they don't cover each other.
  const narrow = !!range && (range.end - range.start) * view.pps < 150

  return (
    <div className="picker-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="picker panel" role="dialog" aria-label={`Choose a part for pad ${pad + 1}`}>
        <div className="picker-head">
          <span className="swatch picker-swatch" style={{ background: PAD_COLORS[pad] }} />
          <b className="picker-title">Pad {pad + 1}</b>
          <span className="muted song">{song.name}</span>
          <div className="spacer" />
          <div className="segmented small" aria-label="Zoom">
            {[1, 4, 16].map((z) => (
              <button key={z} className={Math.abs(zoom - z) / z < 0.05 ? 'on' : ''} onClick={() => zoomButton(z)}>
                {z === 1 ? 'Whole song' : `${z}×`}
              </button>
            ))}
            <button disabled={!range} onClick={() => range && zoomer.current?.fitRange(range.start, range.end)} title="Zoom to the whole part">
              Part
            </button>
          </div>
        </div>

        <div className="picker-stage">
          <div className="picker-flags" aria-hidden>
            {range && view.pps > 0 && (
              <>
                <span className={`flag start ${narrow ? 'out' : ''}`} style={{ left: range.start * view.pps - view.scroll }}>
                  {fmtTime(range.start)}
                </span>
                <span className={`flag end ${narrow ? 'out' : ''}`} style={{ left: range.end * view.pps - view.scroll }}>
                  {fmtTime(range.end)}
                </span>
              </>
            )}
          </div>
          <div className="edge-strip top" onPointerDown={(e) => onStrip(e, 'start')} title="Move the start here" />
          <div ref={box} className="picker-wave" />
          <div className="edge-strip bottom" onPointerDown={(e) => onStrip(e, 'end')} title="Move the end here" />
          {mark !== null && view.pps > 0 && (
            <span
              className="repeat-mark"
              style={{ left: mark * view.pps - view.scroll }}
              title="Repeat point: drag to move, right click to remove"
              onPointerDown={onMarkDown}
              onContextMenu={(e) => {
                e.preventDefault()
                setMark(null)
              }}
            />
          )}
          {song.bpm && <FineGrid bpm={song.bpm} phase={Number(gridEl.current?.dataset.phase ?? 0)} pps={view.pps} scroll={view.scroll} width={box.current?.clientWidth ?? 0} />}
        </div>

        {range && view.pps > 0 && (
          <StretchView
            buffer={source.buffer}
            range={range}
            seconds={((lengthTo ?? naturalBeats(range)) * 60) / project.bpm}
            bpm={project.bpm}
            pps={view.pps}
            scroll={view.scroll}
            width={box.current?.clientWidth ?? 0}
            color={PAD_COLORS[pad]}
          />
        )}
        {!(range && view.pps > 0) && <div className="stretch-view" />}

        <div className="toolbar">
          <button className="icon-btn" onClick={listen} aria-label={playing ? 'Pause' : 'Play'} title="Space">
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <div className="speed-ctl">
            <Knob
              label="Speed"
              min={od ? 0.1 : 0.25}
              max={od ? 2.5 : 1}
              step={0.05}
              def={1}
              value={speed}
              title="Listen slower (only here, the pad stays the same). Double click: normal speed"
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={setSpeed}
            />
          </div>
          <div className="dd-lcd range-read" aria-live="polite">
            <div>
              <small>Start</small>
              {range ? fmtTime(range.start) : '–'}
            </div>
            <div>
              <small>End</small>
              {range ? fmtTime(range.end) : '–'}
            </div>
            <div>
              <small>Part</small>
              {range ? `${(range.end - range.start).toFixed(2)} s` : '–'}
            </div>
          </div>
          {(
            <div className={`len-ctl ${range ? '' : 'off'}`} title="How long the part plays. Longer stretches it out, shorter squeezes it; the pitch stays the same.">
              <span className="muted">Length</span>
              <button className="btn len-step" onClick={() => stepLength(-1)} aria-label="Shorter">
                −
              </button>
              <span className={`len-val mono ${lengthTo !== null ? 'set' : ''}`}>{range ? fmtBeats(lengthTo ?? naturalBeats(range)) : '–'}</span>
              <button className="btn len-step" onClick={() => stepLength(1)} aria-label="Longer">
                +
              </button>
              {(
                <>
                  <button className="btn len-step" style={{ visibility: lengthTo !== null ? 'visible' : 'hidden' }} onClick={hearLength} aria-label={lenPlaying ? 'Stop' : 'Hear it at this length'} title="Hear it at this length">
                    {lenPlaying ? <PauseIcon /> : <PlayIcon />}
                  </button>
                  <button className="btn small" style={{ visibility: lengthTo !== null ? 'visible' : 'hidden' }} onClick={() => setLengthTo(null)} title="Back to its own length">
                    As is
                  </button>
                </>
              )}
            </div>
          )}
          <div className="spacer" />
          {advanced && (
            <>
              <button className="btn" onClick={snapToBeats} disabled={!range || !song.bpm} title={song.bpm ? 'Move the start and end to the nearest beat' : 'The tempo of this song is not known'}>
                Snap to beats
              </button>
              <button className="btn" onClick={fitToSounds} disabled={!range} title="Move the start and end to the nearest sound starts">
                Fit to sounds
              </button>
            </>
          )}
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn solid" onClick={confirm} disabled={!range} title="Enter">
            Use for pad {pad + 1}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * Zoomed far in: a fine grid of beat steps (as fine as fits on screen) over the
 * waveform, so a cut can go exactly on the beat or exactly where a wave starts.
 */
function FineGrid({ bpm, phase, pps, scroll, width }: { bpm: number; phase: number; pps: number; scroll: number; width: number }) {
  const beat = 60 / bpm
  const steps = [4, 8, 16, 32, 64, 128, 256, 512].filter((k) => (beat / k) * pps >= 14)
  if (!steps.length || !width || pps < FINE_PX_PER_SEC) return null
  const k = steps[steps.length - 1]
  const step = beat / k
  /** Every how many lines a number goes (so numbers never crowd). */
  const every = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512].find((m) => m * step * pps >= 70) ?? 512
  const t0 = scroll / pps
  const t1 = (scroll + width) / pps
  const lines = []
  for (let n = Math.floor((t0 - phase) / step); phase + n * step <= t1; n++) {
    const t = phase + n * step
    const strong = n % k === 0 ? 'beat' : n % (k / 4) === 0 ? 'quarter' : n % 4 === 0 ? 'group' : ''
    // Numbers: bar.beat on a beat, the time in seconds between beats.
    let label: string | null = null
    if (n % every === 0) {
      if (n % k === 0) {
        const b = Math.round(n / k)
        label = `${Math.floor(b / 4) + 1}.${(((b % 4) + 4) % 4) + 1}`
      } else label = t.toFixed(t < 10 ? 4 : 3)
    }
    lines.push(
      <span key={n} className={`fine-line ${strong}`} style={{ left: t * pps - scroll }}>
        {label && <i>{label}</i>}
      </span>,
    )
  }
  return (
    <div className="fine-grid" aria-hidden>
      {lines}
    </div>
  )
}

/**
 * The part as it will play: drawn under the song view at the same scale, starting where the part
 * starts. Stretched longer it reaches past the part's end; squeezed it ends before it. The lines
 * are the beats of the project tempo, numbered by bar.
 */
function StretchView({ buffer, range, seconds, bpm, pps, scroll, width, color }: { buffer: AudioBuffer; range: Chop; seconds: number; bpm: number; pps: number; scroll: number; width: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    if (!cv || !width || seconds <= 0) return
    const dpr = window.devicePixelRatio || 1
    const H = 34
    cv.width = Math.round(width * dpr)
    cv.height = Math.round(H * dpr)
    const g = cv.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, width, H)
    const x0 = range.start * pps - scroll
    const x1 = x0 + seconds * pps
    const left = Math.max(0, Math.floor(x0))
    const right = Math.min(width, Math.ceil(x1))
    if (right <= left) return
    g.fillStyle = color
    g.fillRect(left, 0, right - left, H)
    // Waveform: each pixel of the result shows the matching bit of the part.
    const data = buffer.getChannelData(0)
    const sr = buffer.sampleRate
    const len = range.end - range.start
    const k = len / seconds
    g.fillStyle = DREAM_CANVAS.wave
    for (let x = left; x < right; x++) {
      const u0 = (x - x0) / pps
      const a = Math.floor((range.start + u0 * k) * sr)
      const b = Math.max(a + 1, Math.floor((range.start + (u0 + 1 / pps) * k) * sr))
      let lo = 0
      let hi = 0
      const stride = Math.max(1, Math.floor((b - a) / 200))
      for (let i = a; i < b && i < data.length; i += stride) {
        const v = data[i]
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
      const mid = H / 2
      g.fillRect(x, mid - hi * (H / 2 - 2), 1, Math.max(1, (hi - lo) * (H / 2 - 2)))
    }
    // Beats of the project tempo, bars stronger and numbered.
    const beat = 60 / bpm
    const beatPx = beat * pps
    const showBeats = beatPx >= 6
    g.font = "600 10px Orbitron, 'M PLUS Rounded 1c', sans-serif"
    for (let n = 0; n * beat <= seconds + 1e-6; n++) {
      const x = x0 + n * beatPx
      if (x < -1 || x > width + 1) continue
      const bar = n % 4 === 0
      if (!bar && !showBeats) continue
      g.fillStyle = bar ? DREAM_CANVAS.bar : DREAM_CANVAS.beat
      g.fillRect(Math.round(x), 0, 1, H)
      if (bar && (beatPx * 4 >= 22 || n % 16 === 0)) {
        g.fillStyle = DREAM_CANVAS.ink
        g.fillText(String(n / 4 + 1), Math.round(x) + 3, 10)
      }
    }
    g.fillStyle = DREAM_CANVAS.ink
    if (x1 >= 0 && x1 <= width) g.fillRect(Math.round(x1) - 1, 0, 2, H)
  }, [buffer, range, seconds, bpm, pps, scroll, width, color])
  return <canvas ref={ref} className="stretch-view" style={{ width }} aria-hidden />
}
