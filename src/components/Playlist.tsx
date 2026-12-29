import { useEffect, useMemo, useRef, useState } from 'react'
import { PAD_COLORS, SONG_COLORS, currentArrangement, songById, useArrangement, useStore, type Arrangement, type Clip, type Id, type Project } from '../store'
import { barToBeat, beatToBar, beatsPerBar, clipSound, padSound, secondsToBeats, soundSeconds } from '../project/sound'
import * as pl from '../project/playlist'
import { livePosition, seek, togglePlaylist } from '../audio/transport'
import { PlayIcon, StopIcon } from './Waveform'
import { SoundEditor } from './SoundEditor'
import './Playlist.css'

export const TRACK_H = 56
const HEAD_W = 172
const PAD_MIME = 'application/x-dreamchop-pad'
const GRIDS: { v: number; label: string }[] = [
  { v: 0, label: 'Bar' },
  { v: 1, label: 'Beat' },
  { v: 0.5, label: '1/2 beat' },
  { v: 0.25, label: '1/4 beat' },
  { v: -1, label: 'Off' },
]

/** How long a clip's sound lasts, in beats (the most it can be resized to). */
export function clipMaxBeats(project: Project, arr: Arrangement, clip: Clip): number {
  const song = project.songs.find((s) => s.id === clip.songId)
  const cut = song?.pads[clip.pad]
  if (!song || !cut) return clip.length
  return secondsToBeats(soundSeconds(cut.end - cut.start, clipSound(project, arr, clip), song.bpm, project.bpm), project.bpm)
}

export function clipLabel(project: Project, clip: Clip) {
  const song = project.songs.find((s) => s.id === clip.songId)
  const cut = song?.pads[clip.pad]
  return clip.name ?? cut?.name ?? `${song?.name.split(' - ')[0] ?? 'Missing song'} · ${clip.pad + 1}`
}

const fmtPos = (arr: Arrangement, beat: number) => {
  const { bar, sig } = beatToBar(arr, beat)
  const b = Math.floor(bar)
  const inBar = (bar - b) * beatsPerBar(sig)
  return `${b + 1}.${Math.floor(inBar) + 1}`
}

export function Playlist() {
  const arr = useArrangement()
  const project = useStore((s) => s.project)
  const playing = useStore((s) => s.playing)
  const playhead = useStore((s) => s.playhead)
  const selected = useStore((s) => s.selectedClips)
  const gridOpt = useStore((s) => s.options.grid)
  const [ppb, setPpb] = useState(22) // pixels per beat
  const scroller = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const [band, setBand] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)

  const end = Math.max(barToBeat(arr, 64), pl.songEnd(arr) + barToBeat(arr, 16))
  const width = end * ppb

  // Bars and beats for the ruler and grid lines.
  const bars = useMemo(() => {
    const out: { beat: number; n: number; bpb: number }[] = []
    for (let n = 0; ; n++) {
      const beat = barToBeat(arr, n)
      if (beat > end) break
      out.push({ beat, n, bpb: beatsPerBar(beatToBar(arr, beat + 0.001).sig) })
    }
    return out
  }, [arr, end])
  const labelEvery = ppb * 4 < 40 ? 4 : ppb * 4 < 70 ? 2 : 1

  // Live playhead: moved every frame without re-rendering the playlist.
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const x = livePosition() * ppb
      if (head.current) head.current.style.transform = `translateX(${x}px)`
      const sc = scroller.current
      if (sc && useStore.getState().playing) {
        const view = sc.clientWidth - HEAD_W
        if (x > sc.scrollLeft + view - 40 || x < sc.scrollLeft) sc.scrollLeft = Math.max(0, x - 60)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [ppb])

  // Wheel zooms around the mouse; Shift+wheel scrolls sideways; Ctrl+wheel scrolls up/down. Middle-drag pans.
  useEffect(() => {
    const sc = scroller.current
    if (!sc) return
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      if (e.ctrlKey) {
        e.preventDefault()
        sc.scrollTop += e.deltaY
        return
      }
      e.preventDefault()
      const x = e.clientX - sc.getBoundingClientRect().left - HEAD_W + sc.scrollLeft
      const beat = x / ppbRef.current
      const next = Math.max(2, Math.min(400, ppbRef.current * Math.exp(-e.deltaY * 0.0025)))
      ppbRef.current = next
      setPpb(next)
      requestAnimationFrame(() => (sc.scrollLeft = Math.max(0, beat * next - (x - sc.scrollLeft))))
    }
    let pan: { x: number; y: number; l: number; t: number } | null = null
    const down = (e: MouseEvent) => {
      if (e.button !== 1) return
      e.preventDefault()
      pan = { x: e.clientX, y: e.clientY, l: sc.scrollLeft, t: sc.scrollTop }
    }
    const move = (e: MouseEvent) => {
      if (!pan) return
      sc.scrollLeft = pan.l - (e.clientX - pan.x)
      sc.scrollTop = pan.t - (e.clientY - pan.y)
    }
    const up = () => (pan = null)
    sc.addEventListener('wheel', onWheel, { passive: false })
    sc.addEventListener('mousedown', down)
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => {
      sc.removeEventListener('wheel', onWheel)
      sc.removeEventListener('mousedown', down)
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
  }, [])
  const ppbRef = useRef(ppb)
  ppbRef.current = ppb

  /** Beat and track index under a pointer position. */
  const at = (clientX: number, clientY: number) => {
    const sc = scroller.current!
    const r = sc.getBoundingClientRect()
    const beat = (clientX - r.left - HEAD_W + sc.scrollLeft) / ppb
    const lanesTop = r.top + 48 - sc.scrollTop
    const ti = Math.floor((clientY - lanesTop) / TRACK_H)
    return { beat: Math.max(0, beat), ti }
  }

  // ---------- dropping pads in ----------
  function onDrop(e: React.DragEvent) {
    const raw = e.dataTransfer.getData(PAD_MIME)
    if (!raw) return
    e.preventDefault()
    const { songId, pad } = JSON.parse(raw) as { songId: Id; pad: number }
    const s = useStore.getState()
    const song = songById(s, songId)
    const cut = song?.pads[pad]
    if (!song || !cut) return
    const { beat, ti } = at(e.clientX, e.clientY)
    const a = currentArrangement(s)
    const track = a.tracks[Math.max(0, Math.min(a.tracks.length - 1, ti))]
    const secs = soundSeconds(cut.end - cut.start, padSound(song, pad), song.bpm, s.project.bpm)
    pl.addClip(songId, pad, track.id, pl.snap(beat), secs)
  }

  // ---------- clip dragging ----------
  function onClipDown(e: React.PointerEvent, clip: Clip) {
    if (e.button !== 0) return
    e.stopPropagation()
    const el = e.currentTarget as HTMLElement
    const rect = el.getBoundingClientRect()
    const edge = e.clientX - rect.left < 7 ? 'left' : rect.right - e.clientX < 7 ? 'right' : null
    const s = useStore.getState()
    let sel = s.selectedClips
    if (e.ctrlKey || e.metaKey || e.shiftKey) sel = sel.includes(clip.id) ? sel.filter((x) => x !== clip.id) : [...sel, clip.id]
    else if (!sel.includes(clip.id)) sel = [clip.id]
    s.set({ selectedClips: sel })
    const a = currentArrangement(s)
    const base = structuredClone(a.clips)
    const me = base.find((c) => c.id === clip.id)!
    const maxBeats = clipMaxBeats(s.project, a, clip)
    const key = `drag-${clip.id}-${Date.now()}`
    const x0 = e.clientX
    const y0 = e.clientY
    let moved = false
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / ppb
      if (!moved && Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 3) return
      moved = true
      if (edge === 'right') pl.resizeClip(clip.id, 'right', pl.snap(me.start + me.length + dx), me, maxBeats, s.project.bpm, key)
      else if (edge === 'left') pl.resizeClip(clip.id, 'left', pl.snap(me.start + dx), me, maxBeats, s.project.bpm, key)
      else {
        const dBeat = pl.snap(me.start + dx) - me.start
        const shift = Math.round((ev.clientY - y0) / TRACK_H)
        pl.moveClips(useStore.getState().selectedClips, dBeat, shift, base, key)
      }
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      useStore.getState().endGesture()
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }

  // ---------- box select on empty lanes ----------
  function onLanesDown(e: React.PointerEvent) {
    if (e.button !== 0) return
    const sc = scroller.current!
    const r = sc.getBoundingClientRect()
    const p = (ev: { clientX: number; clientY: number }) => ({ x: ev.clientX - r.left - HEAD_W + sc.scrollLeft, y: ev.clientY - r.top - 48 + sc.scrollTop })
    const s0 = p(e)
    const add = e.ctrlKey || e.shiftKey
    const before = add ? useStore.getState().selectedClips : []
    let moved = false
    const move = (ev: PointerEvent) => {
      const s1 = p(ev)
      if (!moved && Math.hypot(s1.x - s0.x, s1.y - s0.y) < 4) return
      moved = true
      const box = { x0: Math.min(s0.x, s1.x), x1: Math.max(s0.x, s1.x), y0: Math.min(s0.y, s1.y), y1: Math.max(s0.y, s1.y) }
      setBand(box)
      const a = currentArrangement(useStore.getState())
      const hit = a.clips.filter((c) => {
        const ti = a.tracks.findIndex((t) => t.id === c.trackId)
        const cx0 = c.start * ppb
        const cx1 = (c.start + c.length) * ppb
        return cx1 > box.x0 && cx0 < box.x1 && (ti + 1) * TRACK_H > box.y0 && ti * TRACK_H < box.y1
      })
      useStore.setState({ selectedClips: [...new Set([...before, ...hit.map((c) => c.id)])] })
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setBand(null)
      if (!moved) {
        useStore.setState({ selectedClips: before, editing: useStore.getState().editing?.level === 'clip' ? null : useStore.getState().editing })
        seek(pl.snap(at(ev.clientX, ev.clientY).beat))
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // ---------- ruler: seek, loop, markers ----------
  function onRulerDown(e: React.PointerEvent) {
    if (e.button !== 0) return
    const go = (ev: { clientX: number; clientY: number }) => seek(pl.snap(at(ev.clientX, ev.clientY).beat))
    go(e)
    const move = (ev: PointerEvent) => !useStore.getState().playing && go(ev)
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  function onLoopDown(e: React.PointerEvent) {
    if (e.button !== 0) return
    const b0 = pl.snap(at(e.clientX, e.clientY).beat)
    const key = `loop-${Date.now()}`
    let moved = false
    const move = (ev: PointerEvent) => {
      const b1 = pl.snap(at(ev.clientX, ev.clientY).beat)
      if (b1 === b0) return
      moved = true
      pl.setLoop({ start: Math.min(b0, b1), end: Math.max(b0, b1), on: true }, key)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      useStore.getState().endGesture()
      if (!moved) pl.setLoop({ on: !currentArrangement(useStore.getState()).loop.on })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  function onMarkerDown(e: React.PointerEvent, id: Id, beat: number) {
    e.stopPropagation()
    if (e.button !== 0) return
    const x0 = e.clientX
    const key = `marker-${id}-${Date.now()}`
    const move = (ev: PointerEvent) => pl.setMarker(id, { beat: Math.max(0, pl.snap(beat + (ev.clientX - x0) / ppb)) }, key)
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      useStore.getState().endGesture()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const [renaming, setRenaming] = useState<Id | null>(null)

  const loop = arr.loop
  const playheadX = playhead * ppb

  return (
    <section className="panel playlist-panel">
      <div className="panel-head pl-toolbar">
        <h2>Playlist</h2>
        <button className="icon-btn" onClick={() => togglePlaylist()} aria-label={playing ? 'Stop' : 'Play'} title="Play / stop (Space)">
          {playing ? <StopIcon /> : <PlayIcon />}
        </button>
        <span className="mono muted pos">{fmtPos(arr, playhead)}</span>
        <label className="num" title="Tempo of the whole playlist">
          <input
            type="number"
            min={40}
            max={240}
            value={Math.round(project.bpm)}
            onChange={(e) => {
              const v = Math.min(240, Math.max(40, Number(e.target.value) || 90))
              useStore.getState().update((p) => {
                p.bpm = v
              }, 'bpm')
            }}
          />
          <span className="muted">BPM</span>
        </label>
        <button className={`btn small ${loop.on ? 'solid' : ''}`} onClick={() => pl.setLoop({ on: !loop.on })} title="Loop the shaded part of the ruler (drag in the ruler's top row to set it)">
          Loop
        </button>
        <label className="inline-range" title="What clips snap to when you move them">
          <span className="muted">Snap</span>
          <select className="select" value={gridOpt} onChange={(e) => useStore.getState().setOption({ grid: Number(e.target.value) })}>
            {GRIDS.map((g) => (
              <option key={g.v} value={g.v}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
        <div className="spacer" />
        <span className="muted hint-inline">Drag pads in · wheel zooms · Alt+T marker · Ctrl+B duplicate</span>
      </div>

      <div className="pl-scroll" ref={scroller}>
        <div className="pl-inner" style={{ width: width + HEAD_W }}>
          {/* ruler */}
          <div className="pl-ruler" style={{ width }}>
            <div className="pl-corner" />
            <div className="pl-markers" onDoubleClick={(e) => pl.addMarker(pl.snap(at(e.clientX, e.clientY).beat))} title="Double-click to add a marker (or Alt+T at the playhead)">
              {arr.markers.map((m) => (
                <div
                  key={m.id}
                  className="pl-marker"
                  style={{ left: m.beat * ppb }}
                  onPointerDown={(e) => onMarkerDown(e, m.id, m.beat)}
                  onDoubleClick={(e) => {
                    e.stopPropagation()
                    setRenaming(m.id)
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    pl.removeMarker(m.id)
                  }}
                  title="Drag to move · double-click to rename · right-click to remove"
                >
                  {renaming === m.id ? (
                    <input
                      autoFocus
                      defaultValue={m.name}
                      onPointerDown={(e) => e.stopPropagation()}
                      onBlur={(e) => {
                        pl.setMarker(m.id, { name: e.target.value || m.name })
                        setRenaming(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                        if (e.key === 'Escape') setRenaming(null)
                      }}
                    />
                  ) : (
                    m.name
                  )}
                </div>
              ))}
            </div>
            <div className="pl-loop" onPointerDown={onLoopDown} title="Drag to set the loop · click to turn looping on or off">
              {loop.end > loop.start && <div className={`pl-loop-range ${loop.on ? 'on' : ''}`} style={{ left: loop.start * ppb, width: (loop.end - loop.start) * ppb }} />}
            </div>
            <div className="pl-bars" onPointerDown={onRulerDown}>
              {bars.map((b) =>
                b.n % labelEvery === 0 ? (
                  <span key={b.n} className="pl-bar" style={{ left: b.beat * ppb }}>
                    {b.n + 1}
                  </span>
                ) : null,
              )}
            </div>
          </div>

          {/* tracks */}
          <div className="pl-body">
            <div className="pl-heads">
              {arr.tracks.map((t) => (
                <TrackHead key={t.id} id={t.id} />
              ))}
              <button className="add pl-add-track" onClick={() => pl.addTrack()}>
                <span className="plus">+</span> Track
              </button>
            </div>
            <div
              className="pl-lanes"
              style={{ width, height: arr.tracks.length * TRACK_H }}
              onPointerDown={onLanesDown}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(PAD_MIME)) {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'copy'
                }
              }}
              onDrop={onDrop}
            >
              <GridLines bars={bars} ppb={ppb} height={arr.tracks.length * TRACK_H} />
              {arr.tracks.map((t, i) => (
                <div key={t.id} className="pl-lane" style={{ top: i * TRACK_H, height: TRACK_H }} />
              ))}
              {loop.on && loop.end > loop.start && <div className="pl-loop-shade" style={{ left: loop.start * ppb, width: (loop.end - loop.start) * ppb }} />}
              {arr.clips.map((c) => {
                const ti = arr.tracks.findIndex((t) => t.id === c.trackId)
                if (ti < 0) return null
                return (
                  <ClipView
                    key={c.id}
                    clip={c}
                    ppb={ppb}
                    top={ti * TRACK_H}
                    selected={selected.includes(c.id)}
                    onPointerDown={(e) => onClipDown(e, c)}
                  />
                )
              })}
              {arr.markers.map((m) => (
                <div key={m.id} className="pl-marker-line" style={{ left: m.beat * ppb }} />
              ))}
              {band && <div className="pl-band" style={{ left: band.x0, top: band.y0, width: band.x1 - band.x0, height: band.y1 - band.y0 }} />}
            </div>
          </div>
          <div className="pl-playhead" ref={head} style={{ transform: `translateX(${playheadX}px)` }} />
        </div>
      </div>
      {!arr.clips.length && <p className="hint">Drag a pad onto a track to start your song. Click the ruler to move the playhead, Space plays.</p>}
    </section>
  )
}

function GridLines({ bars, ppb, height }: { bars: { beat: number; n: number; bpb: number }[]; ppb: number; height: number }) {
  return (
    <svg className="pl-grid" width={bars.length ? bars[bars.length - 1].beat * ppb + 1 : 0} height={height} aria-hidden>
      {bars.map((b) => (
        <g key={b.n}>
          <line x1={b.beat * ppb + 0.5} x2={b.beat * ppb + 0.5} y1={0} y2={height} className="bar" />
          {ppb >= 8 &&
            Array.from({ length: Math.ceil(b.bpb) - 1 }, (_, k) => (
              <line key={k} x1={(b.beat + k + 1) * ppb + 0.5} x2={(b.beat + k + 1) * ppb + 0.5} y1={0} y2={height} className="beat" />
            ))}
        </g>
      ))}
    </svg>
  )
}

function TrackHead({ id }: { id: Id }) {
  const t = useArrangement().tracks.find((x) => x.id === id)
  const [edit, setEdit] = useState(false)
  if (!t) return null
  return (
    <div className="pl-head" style={{ height: TRACK_H, '--c': t.color } as React.CSSProperties}>
      <span className="dot" />
      {edit ? (
        <input
          autoFocus
          className="name-input"
          defaultValue={t.name}
          onBlur={(e) => {
            pl.setTrack(t.id, { name: e.target.value || t.name })
            setEdit(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'Escape') setEdit(false)
          }}
        />
      ) : (
        <span className="pl-head-name" onDoubleClick={() => setEdit(true)} title="Double-click to rename">
          {t.name}
        </span>
      )}
      <div className="pl-head-btns">
        <button className={`tiny ${t.mute ? 'on' : ''}`} onClick={() => pl.setTrack(t.id, { mute: !t.mute })} title="Mute">
          M
        </button>
        <button className={`tiny ${t.solo ? 'on' : ''}`} onClick={() => pl.setTrack(t.id, { solo: !t.solo })} title="Solo: only hear this track">
          S
        </button>
        <input
          type="range"
          min={-30}
          max={6}
          step={1}
          value={t.volume}
          title={`Volume ${t.volume} dB`}
          onChange={(e) => pl.setTrack(t.id, { volume: Number(e.target.value) }, `trackvol-${t.id}`)}
          onPointerUp={() => useStore.getState().endGesture()}
          onDoubleClick={() => pl.setTrack(t.id, { volume: 0 })}
        />
        <button className="tiny ghost" onClick={() => pl.removeTrack(t.id)} title="Remove track (and its clips)">
          ×
        </button>
      </div>
    </div>
  )
}

/** One clip in the playlist, with a small waveform of its sound. */
function ClipView({ clip, ppb, top, selected, onPointerDown }: { clip: Clip; ppb: number; top: number; selected: boolean; onPointerDown: (e: React.PointerEvent) => void }) {
  const project = useStore((s) => s.project)
  const arr = useArrangement()
  const media = useStore((s) => s.media[clip.songId])
  const song = project.songs.find((s) => s.id === clip.songId)
  const cut = song?.pads[clip.pad]
  const canvas = useRef<HTMLCanvasElement>(null)
  const w = Math.max(4, clip.length * ppb)
  const color = clip.color ?? PAD_COLORS[clip.pad] ?? SONG_COLORS[0]
  const linked = pl.linkedCount(arr, clip)
  const sound = clipSound(project, arr, clip)

  useEffect(() => {
    const c = canvas.current
    if (!c || !media || !cut) return
    const W = Math.min(4000, Math.round(w))
    const H = TRACK_H - 22
    c.width = W
    c.height = H
    const g = c.getContext('2d')!
    g.clearRect(0, 0, W, H)
    g.fillStyle = 'rgba(38, 35, 47, 0.45)'
    const d = media.buffer.getChannelData(0)
    const sr = media.buffer.sampleRate
    const total = soundSeconds(cut.end - cut.start, sound, song?.bpm ?? null, project.bpm)
    const secPerPx = (clip.length * 60) / project.bpm / W
    const scale = (cut.end - cut.start) / total // played seconds → source seconds
    for (let x = 0; x < W; x++) {
      const t0 = (clip.offset + x * secPerPx) * scale
      if (t0 > cut.end - cut.start) break
      const src = sound.reverse ? cut.end - t0 : cut.start + t0
      const i0 = Math.floor(src * sr)
      const n = Math.max(1, Math.floor(secPerPx * scale * sr))
      let m = 0
      for (let i = i0; i < i0 + n && i < d.length; i += Math.max(1, Math.floor(n / 64))) m = Math.max(m, Math.abs(d[i]))
      const h = Math.max(1, m * H)
      g.fillRect(x, (H - h) / 2, 1, h)
    }
  }, [media, cut, clip.length, clip.offset, w, project.bpm, sound, song?.bpm])

  return (
    <div
      className={`pl-clip ${selected ? 'sel' : ''} ${!cut ? 'missing' : ''}`}
      style={{ left: clip.start * ppb, top: top + 2, width: w, height: TRACK_H - 4, '--c': color, '--s': song?.color ?? '#999' } as React.CSSProperties}
      onPointerDown={onPointerDown}
      onDoubleClick={() => useStore.setState({ editing: { level: 'clip', clipId: clip.id }, selectedClips: [clip.id] })}
      title={`${clipLabel(project, clip)}${linked > 1 ? ` · linked to ${linked - 1} other cop${linked > 2 ? 'ies' : 'y'}` : ''}`}
    >
      <span className="pl-clip-name">
        {clipLabel(project, clip)}
        {linked > 1 && <span className="pl-linked">∞{linked}</span>}
      </span>
      <canvas ref={canvas} className="pl-clip-wave" />
    </div>
  )
}

/** Below the playlist: the selected clip's name, color and sound. */
export function ClipInspector() {
  const editing = useStore((s) => s.editing)
  const project = useStore((s) => s.project)
  const arr = useArrangement()
  if (editing?.level !== 'clip') return null
  const clip = arr.clips.find((c) => c.id === editing.clipId)
  if (!clip) return null
  const linked = pl.linkedCount(arr, clip)
  return (
    <section className="panel clip-inspector">
      <div className="insp-head">
        <span className="swatch" style={{ background: clip.color ?? PAD_COLORS[clip.pad] }} />
        <input
          className="name-input"
          value={clip.name ?? ''}
          placeholder={clipLabel(project, { ...clip, name: undefined })}
          onChange={(e) => pl.setClipProps([clip.id], { name: e.target.value || undefined }, `clipname-${clip.id}`)}
        />
        <div className="swatches">
          {PAD_COLORS.slice(0, 8).map((c) => (
            <button key={c} className={`swatch-btn ${clip.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => pl.setClipProps([clip.id], { color: c })} aria-label="Color" />
          ))}
        </div>
        <button className="btn ghost small" onClick={() => useStore.setState({ editing: null })}>
          Close
        </button>
      </div>
      {linked > 1 && (
        <p className="linked-note">
          This clip shares its sound with {linked - 1} cop{linked > 2 ? 'ies' : 'y'} (made with Ctrl+B).{' '}
          <button className="link" onClick={() => pl.makeUnique([clip.id])}>
            Make unique
          </button>
        </p>
      )}
      <SoundEditor level="clip" clipId={clip.id} songId={clip.songId} />
    </section>
  )
}
