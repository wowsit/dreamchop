import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin, { type Region } from 'wavesurfer.js/plugins/regions'
import { PAD_COLORS, currentSong, fmtTime, useMedia, useSong, useStore } from '../store'

type Chop = { start: number; end: number }
import { detectHits, snapCut } from '../audio/onsets'
import { hit } from '../audio/engine'
import { wheelZoom } from '../audio/wheelZoom'
import { PauseIcon, PlayIcon } from './Waveform'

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
    return c ? { start: c.start, end: c.end } : null
  })
  const [playing, setPlaying] = useState(false)
  const [zoom, setZoom] = useState(1) // 1 = whole song fits
  const rangeRef = useRef(range)
  rangeRef.current = range
  /** While true, the selected part plays over and over. */
  const looping = useRef(false)

  useEffect(() => {
    if (!box.current) return
    const reg = RegionsPlugin.create()
    const w = WaveSurfer.create({
      container: box.current,
      height: 220,
      waveColor: '#c9c6d3',
      progressColor: '#8f8a9e',
      cursorColor: '#26232f',
      cursorWidth: 1,
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      normalize: true,
      autoScroll: true,
      plugins: [reg],
    })
    ws.current = w
    const zm = wheelZoom(w, box.current, setZoom)
    zoomer.current = zm

    // A new selection snaps to the nearest sound start; dragging an edge only nudges it
    // when a sound starts right there, so small moves stay small.
    const take = (r: Region, fine = false) => {
      let { start, end } = r
      if (useStore.getState().options.snap) {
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
      // Hear it right away, on a loop. Changing the edges while it plays keeps it looping.
      if (!looping.current || !w.isPlaying()) {
        looping.current = true
        w.play(start, end)
      }
    }

    w.on('ready', () => {
      const picks = currentSong(useStore.getState())?.pads ?? []
      // Other pads' parts, faintly, so you can see what you already took.
      picks.forEach((p, j) => {
        if (!p || j === pad) return
        const label = document.createElement('span')
        label.className = 'pick-label'
        label.textContent = String(j + 1)
        const r = reg.addRegion({ id: `other-${j}`, start: p.start, end: p.end, color: `${PAD_COLORS[j]}66`, drag: false, resize: false, content: label })
        if (r.element) r.element.style.pointerEvents = 'none'
      })
      const mine = picks[pad]
      if (mine) sel.current = reg.addRegion({ id: 'sel', start: mine.start, end: mine.end, color: `${PAD_COLORS[pad]}aa` })
      reg.enableDragSelection({ color: `${PAD_COLORS[pad]}aa` })
    })
    reg.on('region-created', (r) => {
      if (r.id.startsWith('other-') || r.id === 'sel') return
      if (sel.current && sel.current !== r) sel.current.remove()
      sel.current = r
      take(r)
    })
    reg.on('region-updated', (r) => r === sel.current && take(r, true))
    w.on('click', () => {
      looping.current = false // click = listen from here, once
      w.play()
    })
    w.on('play', () => setPlaying(true))
    w.on('pause', () => {
      const r = rangeRef.current
      // Reached the end of the part: start it again.
      if (looping.current && r && w.getCurrentTime() >= r.end - 0.03) {
        w.play(r.start, r.end)
        return
      }
      looping.current = false
      setPlaying(false)
    })

    w.loadBlob(source.blob).catch(() => {})
    return () => {
      zm.destroy()
      w.destroy()
      ws.current = null
      zoomer.current = null
      sel.current = null
    }
  }, [source, pad])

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
    st.setPad(pad, { start: r.start, end: r.end, sound: old?.sound ?? {}, name: old?.name })
    st.set({ picking: null, selectedPad: pad, editing: { level: 'cut', pad } })
    setTimeout(() => hit(song.id, pad), 30)
  }
  const advanced = useStore((s) => s.options.advanced)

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
    const hits = detectHits(source.buffer, 0, Math.min(20, source.buffer.duration), 0.5)
    const phase = (hits.find((h) => h > 0.05) ?? 0) % beat
    moveSelection((t) => phase + Math.round((t - phase) / beat) * beat)
  }
  function fitToSounds() {
    moveSelection((t) => snapCut(source.buffer, t, 0.15, 0.15))
  }
  function listen() {
    const w = ws.current
    if (!w) return
    if (w.isPlaying()) {
      looping.current = false
      return w.pause()
    }
    const r = rangeRef.current
    looping.current = !!r
    if (r) w.play(r.start, r.end)
    else w.play()
  }

  // Space listens, Enter keeps it, Esc closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space') listen()
      else if (e.key === 'Enter') confirm()
      else if (e.key === 'Escape') close()
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  return (
    <div className="picker-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="picker panel" role="dialog" aria-label={`Choose a part for pad ${pad + 1}`}>
        <div className="picker-head">
          <span className="swatch" style={{ background: PAD_COLORS[pad] }} />
          <b>Pad {pad + 1}</b>
          <span className="muted song">{song.name}</span>
          <div className="spacer" />
          <div className="segmented small" aria-label="Zoom">
            {[1, 4, 16].map((z) => (
              <button key={z} className={Math.abs(zoom - z) / z < 0.05 ? 'on' : ''} onClick={() => zoomButton(z)}>
                {z === 1 ? 'Whole song' : `${z}×`}
              </button>
            ))}
          </div>
        </div>

        <div ref={box} className="picker-wave" />

        <div className="toolbar">
          <button className="icon-btn" onClick={listen} aria-label={playing ? 'Pause' : 'Play'} title="Space">
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <span className="mono muted">
            {range ? `${fmtTime(range.start)} – ${fmtTime(range.end)} · ${(range.end - range.start).toFixed(2)}s` : 'Nothing selected yet'}
          </span>
          <div className="spacer" />
          {advanced && (
            <>
              <button className="btn ghost" onClick={snapToBeats} disabled={!range || !song.bpm} title={song.bpm ? 'Move the start and end to the nearest beat' : 'The tempo of this song is not known'}>
                Snap to beats
              </button>
              <button className="btn ghost" onClick={fitToSounds} disabled={!range} title="Move the start and end to the nearest sound starts">
                Fit to sounds
              </button>
            </>
          )}
          <button className="btn ghost" onClick={close}>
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
