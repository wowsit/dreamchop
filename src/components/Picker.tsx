import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/plugins/regions'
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
import { ValueControl } from '../ui/ValueControl'
import { Button, Segmented } from '../ui/parts'
import { Dialog } from '../ui/Dialog'
import { barsOrBeats, pct } from '../ui/format'
import { tip } from '../ui/actions'
import { PartGrips, PartMarks, dragPart } from '../ui/Part'
import { addMark, marksOf, nearest, setMarks } from '../project/marks'
import { clamp } from '../project/util'
import './Picker.css'

/** Height of the song's wave. */
const WAVE_H = 220
/** Lengths the − / + buttons step through, in beats. */
const LENGTHS = [0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64]
const BAR_CSS = `.bar-grid { position: absolute; inset: 0; pointer-events: none; z-index: 4; }
.bar-grid.beats { background: repeating-linear-gradient(to right, color-mix(in srgb, var(--ink) 7%, transparent) 0 1px, transparent 1px var(--beat)); background-position-x: var(--phase); }
.bar-line { position: absolute; top: 0; bottom: 0; width: 0; border-left: 1px solid color-mix(in srgb, var(--ink) 14%, transparent); font-size: 0; }
.bar-line.labeled { border-left-color: var(--grid-bar); font: 700 10px/16px var(--font); color: var(--ink); padding-left: 3px; }`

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

/** Bar lines (with numbers) over the waveform, lined up with the song's first hit. */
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
 * The big song view for one pad: drag to select the part this pad should play (see ui/Part.tsx),
 * listen, then "Use for pad N".
 */
export function Picker() {
  const pad = useStore((s) => s.picking)!
  const song = useSong()!
  const source = useMedia()!
  const stage = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const ws = useRef<WaveSurfer | null>(null)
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
   * - Space always plays from the start of the part and loops it. Without a part: from the black line.
   * - Space again stops, and the black line goes back to the start.
   * - Clicking moves the black line; while playing it jumps there. From before the part's end it
   *   loops too, from after it the song just plays on.
   * - Moving an edge while playing takes effect right away.
   */
  const looping = useRef(false)
  /** Listening speed (1 = normal). Only for listening here; the pad isn't changed. */
  const [speed, setSpeed] = useState(1)
  const marks = marksOf(song)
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
      height: WAVE_H,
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
      interact: false, // clicks and drags: onDown
      plugins: [reg],
    })
    ws.current = w
    const zm = wheelZoom(
      w,
      stage.current!,
      (f) => {
        setZoom(f)
        measure()
      },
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
        // The whole part in view, big enough to edit without zooming first.
        zm.fitRange(mine.start, mine.end)
        w.setTime(mine.start)
      }
    })
    // The loop: at the part's end, back to its start (always the current edges). Checked every few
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
    // A part that ends at the very end of the song: the song finishing counts as its end.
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
    w.loadBlob(source.blob, channels, b.duration).catch(() => {})
    return () => {
      clearInterval(loopTimer)
      zm.destroy()
      w.destroy()
      ws.current = null
      zoomer.current = null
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
  /** Hear the part at the new length (the waveform above always plays it as it is). */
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
    putRange({ start, end })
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
    const r = rangeRef.current
    if (w.isPlaying()) {
      looping.current = false
      w.pause()
      if (r) cue(r.start)
      return
    }
    w.play(r ? r.start : w.getCurrentTime()).then(() => {
      looping.current = !!r
    })
  }

  useEffect(() => {
    ws.current?.setPlaybackRate(speed, true)
  }, [speed, source, pad])

  const ppsNow = () => {
    const w = ws.current
    return w ? w.options.minPxPerSec || (stage.current?.clientWidth ?? 1) / Math.max(0.001, w.getDuration()) : 1
  }
  const timeAt = (clientX: number) => (clientX - stage.current!.getBoundingClientRect().left + (ws.current?.getScroll() ?? 0)) / ppsNow()
  /** Put the black line somewhere, without scrolling there. */
  function cue(t: number) {
    const w = ws.current
    if (!w) return
    const x = w.getScroll()
    w.setTime(t)
    w.setScroll(x)
  }
  function putRange(r: Chop | null) {
    rangeRef.current = r
    setRange(r)
  }
  /** Markers pull first, then the start of a sound (unless zoomed in far, or snapping is off in Settings). Alt: free. */
  function snap(t: number, free: boolean, toMarks = true) {
    if (free) return t
    const pps = ppsNow()
    const m = toMarks ? nearest(marks, t, 10 / pps) : null
    if (m !== null) return m
    if (!useStore.getState().options.snap || pps >= FINE_PX_PER_SEC) return t
    const win = clamp(10 / pps, 0.01, 0.08)
    const s = snapCut(source.buffer, t, win, win)
    return Math.abs(s - t) <= win ? s : t
  }
  const part = range && { a: range.start, b: range.end }
  const dur = source.buffer.duration
  const onWave = (e: { clientY: number }) => e.clientY < box.current!.getBoundingClientRect().top + WAVE_H // not its scrollbar
  function onDown(e: React.PointerEvent) {
    const w = ws.current
    if (!w?.getDuration() || e.button !== 0 || !onWave(e)) return
    e.preventDefault()
    const grip = !!(e.target as Element).closest('[data-part]')
    dragPart(e, {
      part,
      length: dur,
      at: timeAt,
      snap,
      view: stage.current!,
      scrollBy: (px) => w.setScroll(Math.max(0, w.getScroll() + px)),
      onChange: (p) => putRange(p && { start: p.a, end: p.b }),
      onUp: (p, moved, t) => {
        if (moved) {
          // Nothing starts by itself: Space plays.
          if (p && !w.isPlaying()) cue(p.a)
          return
        }
        if (grip) return
        const at = clamp(t, 0, dur)
        cue(at)
        const r = rangeRef.current
        looping.current = w.isPlaying() && !!r && at < r.end - 0.005
      },
    })
  }
  function onDouble(e: React.MouseEvent) {
    if (onWave(e) && !(e.target as Element).closest('[data-part]')) addMark(song.id, clamp(snap(timeAt(e.clientX), e.altKey), 0, dur))
  }
  const markHere = () => ws.current && addMark(song.id, ws.current.getCurrentTime())
  function stepEdge(edge: 'start' | 'end', px: number) {
    if (!range) return
    const d = px / ppsNow()
    putRange(edge === 'start' ? { ...range, start: clamp(range.start + d, 0, range.end - 0.02) } : { ...range, end: clamp(range.end + d, range.start + 0.02, dur) })
  }

  // When the part is narrow on screen, the flags hang outward so they don't cover each other.
  const narrow = !!range && (range.end - range.start) * view.pps < 150

  return (
    <Dialog label={`Choose a part for pad ${pad + 1}`} className="picker" onClose={close} undo stay keys={{ 'part.play': () => listen(), 'part.mark': markHere, 'part.keep': () => confirm() }}>
        <div className="picker-head">
          <span className="swatch" style={{ background: PAD_COLORS[pad] }} />
          <b className="picker-title">Pad {pad + 1}</b>
          <span className="picker-song">{song.name}</span>
          <div className="spacer" />
          <Button onClick={markHere} title={tip('Add a marker at the line. Or double-click the wave', 'part.mark')}>
            Marker
          </Button>
          <Segmented label="Zoom" value={[1, 4, 16].find((z) => Math.abs(zoom - z) / z < 0.05) ?? null} options={[1, 4, 16].map((v) => ({ v, label: v === 1 ? 'Whole song' : `${v}×` }))} onChange={zoomButton} />
          <Button disabled={!range} onClick={() => range && zoomer.current?.fitRange(range.start, range.end)} title="Zoom to the whole part">
            Part
          </Button>
        </div>

        <div className="picker-stage" ref={stage} onPointerDown={onDown} onDoubleClick={onDouble}>
          <div className="picker-flags" aria-hidden>
            {range && view.pps > 0 && (
              <>
                <span data-part="start" className={`flag start ${narrow ? 'out' : ''}`} style={{ left: range.start * view.pps - view.scroll }}>
                  {fmtTime(range.start)}
                </span>
                <span data-part="end" className={`flag end ${narrow ? 'out' : ''}`} style={{ left: range.end * view.pps - view.scroll }}>
                  {fmtTime(range.end)}
                </span>
              </>
            )}
          </div>
          <div ref={box} className="picker-wave" />
          {view.pps > 0 && (
            <div className="picker-over" style={{ height: WAVE_H }}>
              {range && (
                <>
                  <div className="picker-part" style={{ left: range.start * view.pps - view.scroll, width: (range.end - range.start) * view.pps }} />
                  <PartGrips x0={range.start * view.pps - view.scroll} x1={range.end * view.pps - view.scroll} width={stage.current?.clientWidth} label={(edge) => fmtTime(range[edge])} onStep={stepEdge} />
                </>
              )}
              <PartMarks
                marks={marks}
                x={(t) => t * view.pps - view.scroll}
                at={timeAt}
                snap={(t, free) => snap(t, free, false)}
                onMove={(i, t, key) => setMarks(song.id, marks.map((m, k) => (k === i ? clamp(t, 0, dur) : m)), key)}
                onDelete={(i) => setMarks(song.id, marks.filter((_, k) => k !== i))}
              />
            </div>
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

        <div className="picker-bar">
          <button className="picker-play" onClick={listen} aria-label={playing ? 'Pause' : 'Play'} title={tip(playing ? 'Pause' : 'Listen', 'part.play')}>
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <ValueControl label="Speed" min={0.25} max={1} over={[0.1, 2.5]} step={0.05} def={1} value={speed} title="Listen slower (only here, the pad stays the same). Double-click: normal speed" format={pct} onChange={setSpeed} />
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
          <div className={`len-ctl ${range ? '' : 'off'}`} title="How long the part plays. Longer stretches it out, shorter squeezes it; the pitch stays the same.">
            <span className="len-name">Length</span>
            <Button className="only-icon" onClick={() => stepLength(-1)} aria-label="Shorter" title="Shorter">
              −
            </Button>
            <span className={`len-val mono ${lengthTo !== null ? 'set' : ''}`}>{range ? barsOrBeats(lengthTo ?? naturalBeats(range)) : '–'}</span>
            <Button className="only-icon" onClick={() => stepLength(1)} aria-label="Longer" title="Longer">
              +
            </Button>
            <Button className="only-icon" style={{ visibility: lengthTo !== null ? 'visible' : 'hidden' }} onClick={hearLength} aria-label={lenPlaying ? 'Stop' : 'Hear it at this length'} title="Hear it at this length">
              {lenPlaying ? <PauseIcon /> : <PlayIcon />}
            </Button>
            <Button style={{ visibility: lengthTo !== null ? 'visible' : 'hidden' }} onClick={() => setLengthTo(null)} title="Back to its own length">
              Reset
            </Button>
          </div>
          <div className="spacer" />
          {advanced && (
            <>
              <Button onClick={snapToBeats} disabled={!range || !song.bpm} title={song.bpm ? 'Move the start and end to the nearest beat' : 'The tempo of this song is not known'}>
                Snap to beats
              </Button>
              <Button onClick={fitToSounds} disabled={!range} title="Move the start and end to the nearest sound starts">
                Fit to sounds
              </Button>
            </>
          )}
          <Button onClick={close}>
            Cancel
          </Button>
          <Button look="main" onClick={confirm} disabled={!range} title={tip('Keep the part', 'part.keep')}>
            Use for pad {pad + 1}
          </Button>
        </div>
    </Dialog>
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
