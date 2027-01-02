import { sourceAudio } from '../audio/joined'
import { peakBetween, peaksOf } from '../audio/peaks'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import * as pads from '../project/pads'
import { DREAM_CANVAS, KIT_ID, PAD_COLORS, SONG_COLORS, currentArrangement, useArrangement, useStore, type Arrangement, type Clip, type Id, type Project } from '../store'
import * as Tone from 'tone'
import { FADE_IN, FADE_OUT } from '../project/hits'
import { barToBeat, beatToBar, beatsPerBar, beatsToSeconds, clipSound, combine, resolveClip, resolvePad, secondsToBeats, soundSeconds } from '../project/sound'
import { clipEvents } from '../project/events'
import { renderEvent } from '../audio/eventSound'
import { openBass } from '../project/openBass'
import * as pl from '../project/playlist'
import { layout, sliceCut, totalOf } from '../project/chop'
import { getMaster, wake } from '../audio/engine'
import { livePosition, seek, trackChain } from '../audio/transport'
import { isOpen, useDeck } from '../ui/deck'
import { SoundHeader } from './SoundHeader'
import { Button, Dropdown, Meter, MuteSolo, NameField, Segmented, Swatches } from '../ui/parts'
import { Menu, MenuItem, MenuLine } from '../ui/Menu'
import { ValueControl } from '../ui/ValueControl'
import { Icon } from '../ui/icons'
import { db } from '../ui/format'
import { tip } from '../ui/actions'
import { carried, drag, PAD_MIME, PATTERN_MIME } from '../ui/drag'
import { useWheelZoom } from '../ui/zoom'
import { clamp } from '../project/util'
import { renderMix, withBusy } from '../audio/exportMix'
import { download, wavBlob } from '../audio/render'
import { WinTools } from './Deck'
import { SoundEditor } from './SoundEditor'
import './Playlist.css'
import { recall, remember } from '../project/remember'

const TRACK_H = 56
const HEAD_W = 172
/** Height of the markers row plus the bar ruler, above the lanes. */
const RULER_H = 40
const MIN_PPB = 2
const MAX_PPB = 400
type Tool = 'select' | 'cut'
const TOOLS: { v: Tool; label: React.ReactNode; title: string }[] = [
  { v: 'select', label: <Icon name="select" />, title: 'Select: move, resize and pick clips' },
  { v: 'cut', label: <Icon name="split" />, title: 'Split: click a clip to cut it in two there' },
]
const GRIDS: { v: number; label: string }[] = [
  { v: 0, label: 'Bar' },
  { v: 1, label: 'Beat' },
  { v: 0.5, label: '1/2 beat' },
  { v: 0.25, label: '1/4 beat' },
  { v: -1, label: 'Off' },
]

/** Play a clip once, through the engine, with its offset and length. */
async function previewClip(clip: Clip) {
  await wake()
  const s = useStore.getState()
  const arr = currentArrangement(s)
  const bpm = s.project.bpm
  const t0 = Tone.now() + 0.05
  for (const ev of clipEvents(s.project, arr, clip)) {
    const r = await renderEvent(ev)
    if (!r) continue
    const dur = Math.min(beatsToSeconds(ev.lengthBeats, bpm), r.seconds - ev.offset)
    if (dur <= 0.001) continue
    const at = beatsToSeconds(ev.startBeat - clip.start, bpm)
    const panner = new Tone.Panner({ pan: ev.sound.pan, channelCount: 2 }).connect(getMaster().input)
    const player = new Tone.Player(r.buffer).connect(panner)
    // A tiny fade when a sound is cut off (by the next hit or the clip end): no click.
    player.fadeIn = ev.fadeIn || FADE_IN
    player.fadeOut = ev.fadeOut || FADE_OUT
    player.playbackRate = r.rate
    player.volume.value = ev.sound.gain
    player.start(t0 + at, ev.offset * r.rate, dur * r.rate)
    player.onstop = () => {
      player.dispose()
      panner.dispose()
    }
  }
}

type MenuState = { x: number; y: number; clipId: Id | null; beat: number }

/** The menu of a right-click: on a clip, or on an empty spot. */
function ClipMenu({ menu, onClose, onRename }: { menu: MenuState; onClose: () => void; onRename: (id: Id) => void }) {
  const arr = useArrangement()
  const selected = useStore((s) => s.selectedClips)
  const clip = menu.clipId ? arr.clips.find((c) => c.id === menu.clipId) : undefined
  const run = (fn: () => void) => () => {
    onClose()
    fn()
  }
  const beat = pl.snap(menu.beat)
  if (!clip)
    return (
      <Menu at={menu} onClose={onClose} label="Playlist">
        {pl.hasClipboard() && (
          <MenuItem action="playlist.paste" onClick={run(() => pl.pasteClips(beat))}>
            Paste here
          </MenuItem>
        )}
        <MenuItem action="playlist.marker" onClick={run(() => pl.addMarker(beat))}>
          Add a marker here
        </MenuItem>
      </Menu>
    )
  const ids = selected.includes(clip.id) ? selected : [clip.id]
  const isBass = useStore((s) => s.project.songs.some((x) => x.id === clip.songId && x.bass))
  const hasFx = pl.clipHasFx(arr, clip)
  return (
    <Menu at={menu} onClose={onClose} label="Clip">
      <MenuItem onClick={run(() => void previewClip(clip).catch(() => {}))}>Play</MenuItem>
      <MenuItem onClick={run(() => useStore.setState({ editing: { level: 'clip', clipId: clip.id } }))}>Edit sound</MenuItem>
      <MenuItem onClick={run(() => onRename(clip.id))}>Rename</MenuItem>
      <Swatches colors={PAD_COLORS} value={clip.color ?? PAD_COLORS[clip.pad]} onPick={(c) => run(() => pl.setClipProps(ids, { color: c }))()} />
      <MenuLine />
      {hasFx && <MenuItem onClick={run(() => pl.copyClipFx(clip.id))}>Copy effects</MenuItem>}
      {pl.hasFxClipboard() && <MenuItem onClick={run(() => pl.pasteClipFx(ids))}>{ids.length > 1 ? `Paste effects on ${ids.length} clips` : 'Paste effects'}</MenuItem>}
      {(hasFx || pl.hasFxClipboard()) && <MenuLine />}
      {clip.start < beat - 0.01 && beat < clip.start + clip.length - 0.01 && (
        <MenuItem action="playlist.split" onClick={run(() => pl.splitClips(ids, beat))}>
          Split here
        </MenuItem>
      )}
      {isBass && <MenuItem onClick={run(() => openBass(clip.songId))}>Edit notes</MenuItem>}
      {!clip.patternId && !isBass && <MenuItem onClick={run(() => useStore.getState().set({ chopClip: clip.id, selectedClips: [clip.id] }))}>Chop</MenuItem>}
      <MenuItem action="playlist.duplicate" onClick={run(() => pl.duplicateClips(ids))}>
        Duplicate
      </MenuItem>
      <MenuItem action="playlist.copy" onClick={run(() => pl.copyClips(ids))}>
        Copy
      </MenuItem>
      {pl.linkedCount(arr, clip) > 1 && <MenuItem onClick={run(() => pl.makeUnique(ids))}>Make unique</MenuItem>}
      <MenuLine />
      <MenuItem danger action="playlist.delete" onClick={run(() => pl.deleteClips(ids))}>
        Delete
      </MenuItem>
    </Menu>
  )
}

/** How long a clip's sound lasts, in beats (the most it can be resized to). */
function clipMaxBeats(project: Project, arr: Arrangement, clip: Clip): number {
  if (clip.patternId) return 4096 // a pattern block repeats its pattern as far as you stretch it
  if (clip.chop) return secondsToBeats(totalOf(layout(project, arr, clip)), project.bpm)
  const r = resolveClip(project, clip)
  if (!r) return clip.length
  if (r.song.bass) return 4096 // so does a bassline
  return secondsToBeats(soundSeconds(r.cut.end - r.cut.start, clipSound(project, arr, clip), r.song.bpm, project.bpm), project.bpm)
}

export function clipLabel(project: Project, clip: Clip) {
  if (clip.name) return clip.name
  if (clip.patternId) return project.patterns.find((x) => x.id === clip.patternId)?.name ?? 'Missing take'
  const r = resolveClip(project, clip)
  if (r?.song.bass) return r.song.name
  const bank = clip.songId === KIT_ID ? 'Kit' : (r?.song.name.split(' - ')[0] ?? 'Missing song')
  return r?.cut.name ?? `${bank} · ${clip.pad + 1}`
}

export function Playlist() {
  const arr = useArrangement()
  const project = useStore((s) => s.project)
  const playhead = useStore((s) => s.playhead)
  const selected = useStore((s) => s.selectedClips)
  const gridOpt = useStore((s) => s.options.grid)
  const [ppb, setPpb] = useState(() => recall('dreamchop.zoom', 22) || 22) // pixels per beat
  const scroller = useRef<HTMLDivElement>(null)
  /** When you last scrolled or zoomed yourself (following the playhead waits a moment after). */
  const userScrolled = useRef(0)
  // Zoom and scroll position are remembered between visits.
  useEffect(() => remember('dreamchop.zoom', ppb), [ppb])
  useEffect(() => {
    const sc = scroller.current
    if (!sc) return
    const saved = recall('dreamchop.scroll', 0)
    if (saved > 0) requestAnimationFrame(() => (sc.scrollLeft = saved))
    let t: ReturnType<typeof setTimeout> | undefined
    const onScroll = () => {
      clearTimeout(t)
      t = setTimeout(() => remember('dreamchop.scroll', Math.round(sc.scrollLeft)), 250)
    }
    sc.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      clearTimeout(t)
      sc.removeEventListener('scroll', onScroll)
    }
  }, [])
  const head = useRef<HTMLDivElement>(null)
  const headMark = useRef<HTMLDivElement>(null)
  const [tool, setTool] = useState<Tool>('select')
  const automationOpen = useDeck((s) => isOpen(s, 'automation'))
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
      if (headMark.current) headMark.current.style.transform = `translateX(${x}px)`
      const sc = scroller.current
      // Follow the playhead, but not while (or just after) you scroll or zoom yourself.
      if (sc && useStore.getState().playing && useStore.getState().options.follow && performance.now() > userScrolled.current + 1500) {
        const view = sc.clientWidth - HEAD_W
        if (x > sc.scrollLeft + view - 40 || x < sc.scrollLeft) sc.scrollLeft = Math.max(0, x - 60)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [ppb])

  const mine = () => void (userScrolled.current = performance.now())
  const onZoom = (v: number) => {
    mine()
    setPpb(v)
  }
  const zoom = useWheelZoom(scroller, { scale: ppb, min: MIN_PPB, max: MAX_PPB, onScale: onZoom, left: HEAD_W })

  // Middle-drag moves around.
  useEffect(() => {
    const sc = scroller.current
    if (!sc) return
    // Your own scrolling (wheel sideways, scrollbar, touchpad) pauses following the playhead.
    sc.addEventListener('wheel', mine, { passive: true })
    const barDown = (e: PointerEvent) => e.target === sc && mine()
    sc.addEventListener('pointerdown', barDown)
    // Middle button: drag = move around; click on a clip (without moving) = delete it.
    let pan: { x: number; y: number; l: number; t: number; clip: string | null; moved: boolean } | null = null
    const down = (e: MouseEvent) => {
      if (e.button !== 1) return
      e.preventDefault()
      const clip = (e.target as HTMLElement).closest<HTMLElement>('[data-clip-id]')?.dataset.clipId ?? null
      pan = { x: e.clientX, y: e.clientY, l: sc.scrollLeft, t: sc.scrollTop, clip, moved: false }
    }
    const move = (e: MouseEvent) => {
      if (!pan) return
      if (Math.hypot(e.clientX - pan.x, e.clientY - pan.y) > 4) pan.moved = true
      mine()
      sc.scrollLeft = pan.l - (e.clientX - pan.x)
      sc.scrollTop = pan.t - (e.clientY - pan.y)
    }
    const up = (e: MouseEvent) => {
      if (pan && e.button === 1 && !pan.moved && pan.clip) pl.deleteClips([pan.clip])
      pan = null
    }
    sc.addEventListener('mousedown', down)
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => {
      sc.removeEventListener('wheel', mine)
      sc.removeEventListener('pointerdown', barDown)
      sc.removeEventListener('mousedown', down)
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
  }, [])
  /** The whole song fits the width of the window. */
  function zoomFit() {
    const sc = scroller.current
    if (!sc) return
    const a = currentArrangement(useStore.getState())
    const beats = Math.max(barToBeat(a, 4), pl.songEnd(a))
    flushSync(() => onZoom(clamp((sc.clientWidth - HEAD_W - 16) / beats, MIN_PPB, MAX_PPB)))
    sc.scrollLeft = 0
  }

  /** Beat and track index under a pointer position. */
  const at = (clientX: number, clientY: number) => {
    const sc = scroller.current!
    const r = sc.getBoundingClientRect()
    const beat = (clientX - r.left - HEAD_W + sc.scrollLeft) / ppb
    const lanesTop = r.top + RULER_H - sc.scrollTop
    const ti = Math.floor((clientY - lanesTop) / TRACK_H)
    return { beat: Math.max(0, beat), ti }
  }

  // ---------- dropping pads in ----------
  // What is dragged in, shown as the clip it will be: its real length, where it lands.
  const [ghost, setGhost] = useState<Clip | null>(null)
  useEffect(() => {
    const end = () => setGhost(null)
    window.addEventListener('dragend', end)
    return () => window.removeEventListener('dragend', end)
  }, [])
  function onDragOver(e: React.DragEvent) {
    if (!e.dataTransfer.types.includes(PAD_MIME) && !e.dataTransfer.types.includes(PATTERN_MIME)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    const s = useStore.getState()
    const a = currentArrangement(s)
    const { beat, ti } = at(e.clientX, e.clientY)
    const trackId = a.tracks[clamp(ti, 0, a.tracks.length - 1)].id
    const start = pl.snap(beat)
    if (ghost && ghost.start === start && ghost.trackId === trackId) return
    const clip = { id: 'ghost', trackId, start, offset: 0, soundRef: 'ghost' }
    if (carried.mime === PATTERN_MIME) {
      const p = s.project.patterns.find((x) => x.id === carried.data)
      if (p) setGhost({ ...clip, songId: p.bank, pad: 0, patternId: p.id, length: p.length })
    } else if (carried.mime === PAD_MIME) {
      const { songId, pad } = JSON.parse(carried.data) as { songId: Id; pad: number }
      const r = resolvePad(s.project, songId, pad)
      if (r) setGhost({ ...clip, songId, pad, length: Math.max(0.0625, secondsToBeats(padSeconds(r, s.project.bpm), s.project.bpm)) })
    }
  }
  const padSeconds = (r: NonNullable<ReturnType<typeof resolvePad>>, bpm: number) => soundSeconds(r.cut.end - r.cut.start, combine(...r.patches), r.song.bpm, bpm)
  function onDrop(e: React.DragEvent) {
    setGhost(null)
    const s = useStore.getState()
    const { beat, ti } = at(e.clientX, e.clientY)
    const a = currentArrangement(s)
    const track = a.tracks[Math.max(0, Math.min(a.tracks.length - 1, ti))]
    const pat = e.dataTransfer.getData(PATTERN_MIME)
    if (pat) {
      e.preventDefault()
      pl.addPatternClip(pat, track.id, pl.snap(beat))
      return
    }
    const raw = e.dataTransfer.getData(PAD_MIME)
    if (!raw) return
    e.preventDefault()
    const { songId, pad } = JSON.parse(raw) as { songId: Id; pad: number }
    const r = resolvePad(s.project, songId, pad)
    if (!r) return
    pl.addClip(songId, pad, track.id, pl.snap(beat), padSeconds(r, s.project.bpm))
  }

  // ---------- dragging near the left/right edge scrolls the playlist along ----------
  useEffect(() => {
    const sc = scroller.current
    if (!sc) return
    let raf = 0
    let held: { x: number; y: number; x0: number; target: EventTarget; on: boolean } | null = null
    const tick = () => {
      if (!held) return
      const r = sc.getBoundingClientRect()
      const left = r.left + HEAD_W
      const zone = 48
      let v = 0
      if (held.on && held.x < left + zone) v = -Math.min(40, Math.ceil((left + zone - held.x) / 3))
      else if (held.on && held.x > r.right - zone) v = Math.min(40, Math.ceil((held.x - (r.right - zone)) / 3))
      if (v) {
        const before = sc.scrollLeft
        sc.scrollLeft += v
        // Let the drag see the new spot under the pointer.
        if (sc.scrollLeft !== before) held.target.dispatchEvent(new PointerEvent('pointermove', { clientX: held.x, clientY: held.y, bubbles: true }))
      }
      raf = requestAnimationFrame(tick)
    }
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return
      const r = sc.getBoundingClientRect()
      const t = e.target as HTMLElement
      // Not for the track heads (their sliders) or text fields.
      if (e.clientX < r.left + HEAD_W || t.closest('input, select, textarea, .pl-heads')) return
      held = { x: e.clientX, y: e.clientY, x0: e.clientX, target: t, on: false }
      raf = requestAnimationFrame(tick)
    }
    const move = (e: PointerEvent) => {
      if (!held || !e.isTrusted) return
      held.x = e.clientX
      held.y = e.clientY
      if (Math.abs(e.clientX - held.x0) > 6) held.on = true
    }
    const up = () => {
      held = null
      cancelAnimationFrame(raf)
    }
    sc.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    return () => {
      up()
      sc.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
    }
  }, [])

  // ---------- clip dragging ----------
  function onClipDown(e: React.PointerEvent, clip: Clip) {
    if (e.button !== 0) return
    e.stopPropagation()
    if (tool === 'cut') {
      // Split tool: cut the clip (and the other selected ones under that beat) where you click.
      const s = useStore.getState()
      const ids = s.selectedClips.includes(clip.id) ? s.selectedClips : [clip.id]
      pl.splitClips(ids, pl.snap(at(e.clientX, e.clientY).beat))
      return
    }
    const el = e.currentTarget as HTMLElement
    const rect = el.getBoundingClientRect()
    const grip = Math.min(7, rect.width / 6) // short clips: most of it moves the clip (as in Playlist.css)
    const edge = e.clientX - rect.left < grip ? 'left' : rect.right - e.clientX < grip ? 'right' : null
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
    const sc0 = scroller.current?.scrollLeft ?? 0
    let moved = false
    el.setPointerCapture(e.pointerId)
    // Dragged out onto an empty pad: that pad gets the clip's sound (the clip stays where it was).
    let padTarget: HTMLElement | null = null
    const bank = s.kitOpen ? KIT_ID : s.songId
    const setTarget = (t: HTMLElement | null) => {
      if (t === padTarget) return
      padTarget?.classList.remove('drop', 'nodrop')
      padTarget = t
      if (t) t.classList.add(bank && pads.clipFitsBank(clip, bank) ? 'drop' : 'nodrop')
    }
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0 + (scroller.current?.scrollLeft ?? 0) - sc0) / ppb
      if (!moved && Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 3) return
      moved = true
      const over = !edge ? (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('.pad.empty[data-pad]') ?? null : null
      setTarget(over)
      if (over) return pl.moveClips(useStore.getState().selectedClips, 0, 0, base, key)
      if (edge === 'right') pl.resizeClip(clip.id, 'right', pl.snap(me.start + me.length + dx), me, maxBeats, s.project.bpm, key)
      else if (edge === 'left') pl.resizeClip(clip.id, 'left', pl.snap(me.start + dx), me, maxBeats, s.project.bpm, key)
      else {
        const dBeat = pl.snap(me.start + dx) - me.start
        const shift = Math.round((ev.clientY - y0) / TRACK_H)
        pl.moveClips(useStore.getState().selectedClips, dBeat, shift, base, key)
      }
    }
    drag(move, () => {
      useStore.getState().endGesture()
      if (padTarget && bank) pads.padFromClip(clip, bank, Number(padTarget.dataset.pad))
      setTarget(null)
    })
  }

  // ---------- box select on empty lanes ----------
  function onLanesDown(e: React.PointerEvent) {
    if (e.button !== 0) return
    const sc = scroller.current!
    const r = sc.getBoundingClientRect()
    const p = (ev: { clientX: number; clientY: number }) => ({ x: ev.clientX - r.left - HEAD_W + sc.scrollLeft, y: ev.clientY - r.top - RULER_H + sc.scrollTop })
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
    drag(move, (ev) => {
      setBand(null)
      if (!moved && ev.type === 'pointerup') {
        useStore.setState({ selectedClips: before, editing: useStore.getState().editing?.level === 'clip' ? null : useStore.getState().editing })
        seek(pl.snap(at(ev.clientX, ev.clientY).beat))
      }
    })
  }

  // ---------- ruler: seek, loop, markers ----------
  /**
   * Timeline, like FL Studio: click = move the playhead; drag = select time, which then loops;
   * drag an edge of the selection to change it; right-click or double-click = no selection.
   */
  function onRulerDown(e: React.PointerEvent) {
    if (e.button !== 0) return
    const lp = currentArrangement(useStore.getState()).loop
    const has = lp.on && lp.end > lp.start
    const raw0 = at(e.clientX, e.clientY).beat
    const near = (b: number) => Math.abs((raw0 - b) * ppb) < 7
    const fixed = has && near(lp.start) ? lp.end : has && near(lp.end) ? lp.start : null
    const b0 = fixed ?? pl.snap(raw0)
    const x0 = e.clientX
    const key = `loop-${Date.now()}`
    let moved = false
    if (fixed === null) seek(pl.snap(raw0))
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return
      moved = true
      const b1 = pl.snap(at(ev.clientX, ev.clientY).beat)
      if (b1 === b0) return
      pl.setLoop({ start: Math.min(b0, b1), end: Math.max(b0, b1), on: true }, key)
    }
    drag(move, () => {
      // A new selection starts playing from its start (when stopped).
      const l = currentArrangement(useStore.getState()).loop
      if (moved && fixed === null && !useStore.getState().playing && l.on) seek(l.start)
    })
  }
  const clearLoop = (e: React.MouseEvent) => {
    e.preventDefault()
    pl.setLoop({ on: false })
  }
  function onMarkerDown(e: React.PointerEvent, id: Id, beat: number) {
    e.stopPropagation()
    if (e.button !== 0) return
    const x0 = e.clientX
    const sc0 = scroller.current?.scrollLeft ?? 0
    const key = `marker-${id}-${Date.now()}`
    drag((ev) => pl.setMarker(id, { beat: Math.max(0, pl.snap(beat + (ev.clientX - x0 + (scroller.current?.scrollLeft ?? 0) - sc0) / ppb)) }, key))
  }
  const [renaming, setRenaming] = useState<Id | null>(null)
  const [renamingClip, setRenamingClip] = useState<Id | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  function onClipMenu(e: React.MouseEvent, clip: Clip) {
    e.preventDefault()
    e.stopPropagation()
    const s = useStore.getState()
    if (!s.selectedClips.includes(clip.id)) s.set({ selectedClips: [clip.id] })
    setMenu({ x: e.clientX, y: e.clientY, clipId: clip.id, beat: at(e.clientX, e.clientY).beat })
  }
  function onLanesMenu(e: React.MouseEvent) {
    e.preventDefault()
    setMenu({ x: e.clientX, y: e.clientY, clipId: null, beat: at(e.clientX, e.clientY).beat })
  }

  const loop = arr.loop
  const playheadX = playhead * ppb

  return (
    <section className={`panel playlist-panel ${tool === 'cut' ? 'tool-cut' : ''}`}>
      <WinTools win="playlist" slot="tools">
        <Segmented label="Tools" value={tool} options={TOOLS} onChange={setTool} />
        <Button icon="automation" chosen={automationOpen} title={automationOpen ? 'Close the automation window' : 'Open the automation window'} onClick={() => (automationOpen ? useDeck.getState().close('automation') : useDeck.getState().open('automation'))} />
        <label className="pl-bpm" title="Tempo of the whole playlist">
          <TempoField bpm={project.bpm} />
          <span>BPM</span>
        </label>
        <label className="pl-snap" title="What clips snap to when you move them">
          <span>Snap</span>
          <Dropdown value={gridOpt} label="Snap" onChange={(e) => useStore.getState().setOption({ grid: Number(e.target.value) })}>
            {GRIDS.map((g) => (
              <option key={g.v} value={g.v}>
                {g.label}
              </option>
            ))}
          </Dropdown>
        </label>
        <Button onClick={() => pl.addTrack()} title="Add a track">
          + Track
        </Button>
      </WinTools>

      <Overview scroller={scroller} ppb={ppb} end={end} onJump={(beat) => {
        const sc = scroller.current
        if (!sc) return
        mine()
        sc.scrollLeft = Math.max(0, beat * ppb - (sc.clientWidth - HEAD_W) / 2)
      }} />

      <div className="pl-scroll" ref={scroller}>
        <div className="pl-inner" style={{ width: width + HEAD_W }}>
          {/* corner (zoom) + markers + ruler */}
          <div className="pl-top" style={{ width: width + HEAD_W }}>
            <div className="pl-corner">
              <Button icon="zoomOut" onClick={() => zoom(1 / 1.4)} title="Zoom out" />
              <Button icon="zoomIn" onClick={() => zoom(1.4)} title="Zoom in" />
              <Button icon="fit" onClick={zoomFit} title="Fit the whole song in the window" />
            </div>
            <div className="pl-ruler" style={{ width }}>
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
                    title="Drag to move · double-click to rename · right-click to delete"
                  >
                    {renaming === m.id ? (
                      <NameField label="Marker name" value={m.name} onSave={(name) => pl.setMarker(m.id, { name })} onDone={() => setRenaming(null)} />
                    ) : (
                      m.name
                    )}
                  </div>
                ))}
              </div>
              <div
                className="pl-bars"
                onPointerDown={onRulerDown}
                onContextMenu={clearLoop}
                onDoubleClick={clearLoop}
                title="Click: play from here · drag: select time to loop · right-click: no selection"
              >
                {loop.on && loop.end > loop.start && (
                  <div className="pl-loop-band" style={{ left: loop.start * ppb, width: (loop.end - loop.start) * ppb }}>
                    <i className="pl-loop-edge l" />
                    <i className="pl-loop-edge r" />
                  </div>
                )}
                {bars.map((b) =>
                  b.n % labelEvery === 0 ? (
                    <span key={b.n} className="pl-bar" style={{ left: b.beat * ppb }}>
                      {b.n + 1}
                    </span>
                  ) : null,
                )}
                <div className="pl-head-mark" ref={headMark} style={{ transform: `translateX(${playheadX}px)` }} />
              </div>
            </div>
          </div>

          {/* tracks */}
          <div className="pl-body">
            <div className="pl-heads">
              {arr.tracks.map((t, i) => (
                <TrackHead key={t.id} id={t.id} n={i + 1} />
              ))}
            </div>
            <div
              className="pl-lanes"
              style={{ width, height: arr.tracks.length * TRACK_H }}
              onPointerDown={onLanesDown}
              onContextMenu={onLanesMenu}
              onDragOver={onDragOver}
              onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setGhost(null)}
              onDrop={onDrop}
              title={arr.clips.length ? undefined : 'Drop pads here'}
            >
              <GridLines bars={bars} ppb={ppb} height={arr.tracks.length * TRACK_H} />
              {arr.tracks.map((t, i) => (
                <div key={t.id} className="pl-lane" style={{ top: i * TRACK_H, height: TRACK_H }} />
              ))}
              {loop.on && loop.end > loop.start && (
                <>
                  <div className="pl-loop-dim" style={{ left: 0, width: loop.start * ppb }} />
                  <div className="pl-loop-dim" style={{ left: loop.end * ppb, right: 0 }} />
                </>
              )}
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
                    onContextMenu={(e) => onClipMenu(e, c)}
                    renaming={renamingClip === c.id}
                    onRenameDone={() => setRenamingClip(null)}
                  />
                )
              })}
              {ghost && (
                <div className="pl-ghost">
                  <ClipView clip={ghost} ppb={ppb} top={arr.tracks.findIndex((t) => t.id === ghost.trackId) * TRACK_H} selected onPointerDown={() => {}} onContextMenu={() => {}} renaming={false} onRenameDone={() => {}} />
                </div>
              )}
              {arr.markers.map((m) => (
                <div key={m.id} className="pl-marker-line" style={{ left: m.beat * ppb }} />
              ))}
              {band && <div className="pl-band" style={{ left: band.x0, top: band.y0, width: band.x1 - band.x0, height: band.y1 - band.y0 }} />}
            </div>
          </div>
          <div className="pl-playhead" ref={head} style={{ transform: `translateX(${playheadX}px)` }} />
        </div>
      </div>
      {menu && <ClipMenu menu={menu} onClose={closeMenu} onRename={setRenamingClip} />}
    </section>
  )
}

/**
 * The whole song in one thin strip: every clip as a short colored line, one row per track,
 * with a frame around the part you see. Click or drag to go there.
 */
function Overview({ scroller, ppb, end, onJump }: { scroller: React.RefObject<HTMLDivElement | null>; ppb: number; end: number; onJump: (beat: number) => void }) {
  const arr = useArrangement()
  const patterns = useStore((s) => s.project.patterns)
  const view = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  // The frame follows scrolling and zooming without re-rendering.
  useEffect(() => {
    const sc = scroller.current
    if (!sc) return
    const place = () => {
      const v = view.current
      if (!v) return
      const total = end * ppb
      v.style.left = `${Math.min(100, (sc.scrollLeft / total) * 100)}%`
      v.style.width = `${Math.min(100, ((sc.clientWidth - HEAD_W) / total) * 100)}%`
    }
    place()
    sc.addEventListener('scroll', place, { passive: true })
    const ro = new ResizeObserver(place)
    ro.observe(sc)
    return () => {
      sc.removeEventListener('scroll', place)
      ro.disconnect()
    }
  }, [scroller, ppb, end])
  const rows = Math.max(1, arr.tracks.length)
  const lines = useMemo(
    () =>
      arr.clips.map((c) => {
        const ti = arr.tracks.findIndex((t) => t.id === c.trackId)
        const pattern = c.patternId ? patterns.find((x) => x.id === c.patternId) : undefined
        return { id: c.id, ti, left: (c.start / end) * 100, width: (c.length / end) * 100, color: c.color ?? (pattern ? pattern.color : PAD_COLORS[c.pad]) ?? SONG_COLORS[0] }
      }),
    [arr.clips, arr.tracks, patterns, end],
  )
  const jump = (e: React.PointerEvent) => {
    const r = strip.current!.getBoundingClientRect()
    onJump(((e.clientX - r.left) / r.width) * end)
  }
  return (
    <div className="pl-overview">
      <div
        className="pl-overview-strip"
        ref={strip}
        role="button"
        aria-label="Song overview"
        title="The whole song: click or drag to go there"
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          jump(e)
        }}
        onPointerMove={(e) => e.buttons & 1 && jump(e)}
      >
        {lines.map((l) =>
          l.ti < 0 ? null : (
            <i key={l.id} style={{ left: `${l.left}%`, width: `max(1px, ${l.width}%)`, top: `${(l.ti / rows) * 100}%`, height: `max(1px, calc(${100 / rows}% - 1px))`, background: l.color }} />
          ),
        )}
        <div className="pl-overview-view" ref={view} />
      </div>
    </div>
  )
}

function GridLines({ bars, ppb, height }: { bars: { beat: number; n: number; bpb: number }[]; ppb: number; height: number }) {
  return (
    <svg className="pl-grid" width={bars.length ? bars[bars.length - 1].beat * ppb + 1 : 0} height={height} aria-hidden>
      {bars.map((b) => (
        <g key={b.n}>
          <line x1={b.beat * ppb + 0.5} x2={b.beat * ppb + 0.5} y1={0} y2={height} className="bar" stroke={DREAM_CANVAS.bar} />
          {ppb >= 8 &&
            Array.from({ length: Math.ceil(b.bpb) - 1 }, (_, k) => (
              <line key={k} x1={(b.beat + k + 1) * ppb + 0.5} x2={(b.beat + k + 1) * ppb + 0.5} y1={0} y2={height} className="beat" stroke={DREAM_CANVAS.beat} />
            ))}
        </g>
      ))}
    </svg>
  )
}

function TrackHead({ id, n }: { id: Id; n: number }) {
  const t = useArrangement().tracks.find((x) => x.id === id)
  const [edit, setEdit] = useState(false)
  const [menu, setMenu] = useState(false)
  const more = useRef<HTMLButtonElement>(null)
  const run = (fn: () => void) => () => {
    setMenu(false)
    fn()
  }
  if (!t) return null
  return (
    <div className="pl-head" style={{ height: TRACK_H }}>
      <span className="pl-head-n" aria-hidden>
        {n}
      </span>
      {edit ? (
        <NameField label="Track name" value={t.name} onSave={(name) => pl.setTrack(t.id, { name })} onDone={() => setEdit(false)} />
      ) : (
        <span className="pl-head-name" onDoubleClick={() => setEdit(true)} title={`${t.name} · double-click to rename`}>
          {t.name}
        </span>
      )}
      <span className="pl-head-btns">
        <MuteSolo mute={t.mute} solo={t.solo} onMute={() => pl.setTrack(t.id, { mute: !t.mute })} onSolo={() => pl.setTrack(t.id, { solo: !t.solo })} />
        <Button ref={more} size="small" look="quiet" className="pl-more" chosen={menu} aria-label="Track menu" aria-haspopup="menu" aria-expanded={menu} title="More" onClick={() => setMenu(!menu)}>
          •••
        </Button>
      </span>
      <span className="pl-head-vol">
        <ValueControl
          label="Volume"
          size={30}
          min={-30}
          max={6}
          over={[-66, 42]}
          step={1}
          def={0}
          value={t.volume}
          format={db}
          title={`Volume ${db(t.volume)}`}
          onChange={(v) => pl.setTrack(t.id, { volume: v }, `trackvol-${t.id}`)}
        />
      </span>
      <TrackMeter id={t.id} />
      {menu && (
        <Menu at={more} label="Track" onClose={() => setMenu(false)}>
          <MenuItem onClick={run(() => setEdit(true))}>Rename</MenuItem>
          <MenuItem onClick={run(() => pl.setTrack(t.id, { mute: !t.mute }))}>{t.mute ? 'Unmute' : 'Mute'}</MenuItem>
          <MenuItem onClick={run(() => pl.setTrack(t.id, { solo: !t.solo }))}>{t.solo ? 'Unsolo' : 'Solo'}</MenuItem>
          <MenuItem onClick={run(() => pl.setTrack(t.id, { volume: 0 }))}>Volume to 0 dB</MenuItem>
          <MenuLine />
          <MenuItem danger onClick={run(() => pl.removeTrack(t.id))}>
            Delete the track and its clips
          </MenuItem>
        </Menu>
      )}
    </div>
  )
}

const SILENT = [-Infinity, -Infinity]
/** How loud this track is right now, tapped from its channel while it plays. */
function TrackMeter({ id }: { id: Id }) {
  const tap = useRef<{ chain: NonNullable<ReturnType<typeof trackChain>>; meter: Tone.Meter } | null>(null)
  const drop = () => {
    const t = tap.current
    tap.current = null
    try {
      t?.chain.channel.disconnect(t.meter)
    } catch {
      // the chain was already taken down
    }
    t?.meter.dispose()
  }
  useEffect(() => drop, []) // eslint-disable-line react-hooks/exhaustive-deps
  const read = () => {
    const chain = useStore.getState().playing ? trackChain(id) : undefined
    if (chain !== tap.current?.chain) {
      drop()
      if (chain) {
        const meter = new Tone.Meter({ channelCount: 2, smoothing: 0.6 })
        chain.channel.connect(meter)
        tap.current = { chain, meter }
      }
    }
    const v = tap.current?.meter.getValue() ?? SILENT
    return Array.isArray(v) ? v : [v, v]
  }
  return <Meter read={read} className="pl-meter" />
}

/** One clip in the playlist, with a small waveform of its sound. */
type ClipViewProps = {
  clip: Clip
  ppb: number
  top: number
  selected: boolean
  onPointerDown: (e: React.PointerEvent) => void
  onContextMenu: (e: React.MouseEvent) => void
  renaming: boolean
  onRenameDone: () => void
}
function ClipView({ clip, ppb, top, selected, onPointerDown, onContextMenu, renaming, onRenameDone }: ClipViewProps) {
  const project = useStore((s) => s.project)
  const arr = useArrangement()
  const rp = clip.patternId ? null : resolveClip(project, clip)
  const pattern = clip.patternId ? project.patterns.find((x) => x.id === clip.patternId) : undefined
  const media = useStore((s) => (rp ? s.media[rp.song.id] : undefined))
  const song = rp?.song
  const cut = rp?.cut
  const line = song?.bass
  const canvas = useRef<HTMLCanvasElement>(null)
  const w = Math.max(4, clip.length * ppb)
  const color = clip.color ?? (pattern ? pattern.color : PAD_COLORS[clip.pad]) ?? SONG_COLORS[0]
  const linked = pl.linkedCount(arr, clip)
  const sound = clipSound(project, arr, clip)
  // Only what changes the picture: the settings object itself is new on every render.
  const soundKey = `${sound.reverse}|${sound.stretch}|${sound.matchTempo}|${sound.repitch}|${sound.pitch}`
  const el = useRef<HTMLDivElement>(null)
  const [label, setLabel] = useState<string | null>(null)
  const lengthSec = beatsToSeconds(clip.length, project.bpm)
  const fadeInPx = Math.min(sound.fadeIn, lengthSec) * (ppb * project.bpm) / 60
  const fadeOutPx = Math.min(sound.fadeOut, lengthSec) * (ppb * project.bpm) / 60
  const H = TRACK_H - 4

  function select() {
    const s = useStore.getState()
    if (!s.selectedClips.includes(clip.id)) s.set({ selectedClips: [clip.id] })
  }

  /** Drag a fade handle: sets the clip-level fadeIn / fadeOut (seconds). */
  function onFadeDown(e: React.PointerEvent, side: 'in' | 'out') {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    select()
    const base = side === 'in' ? sound.fadeIn : sound.fadeOut
    const x0 = e.clientX
    const key = `cfade-${side}-${clip.id}-${Date.now()}`
    const secPerPx = 60 / (ppb * project.bpm)
    const move = (ev: PointerEvent) => {
      const d = (side === 'in' ? ev.clientX - x0 : x0 - ev.clientX) * secPerPx
      const v = clamp(base + d, 0, lengthSec)
      pl.setClipSound([clip.id], side === 'in' ? { fadeIn: v } : { fadeOut: v }, key)
      setLabel(`${side === 'in' ? 'Fade in' : 'Fade out'} ${v.toFixed(2)} s`)
    }
    drag(move, () => setLabel(null))
  }

  // Pattern blocks: draw the hits, one row per pad, repeating like the sound does.
  useEffect(() => {
    const c = canvas.current
    if (!c || !pattern) return
    const W = Math.min(4000, Math.round(w))
    const Hh = TRACK_H - 22
    c.width = W
    c.height = Hh
    const g = c.getContext('2d')!
    g.clearRect(0, 0, W, Hh)
    const rows = [...new Set(pattern.hits.map((h) => h.pad))].sort((a, b) => a - b)
    const rh = Hh / Math.max(1, rows.length)
    const off = secondsToBeats(clip.offset, project.bpm)
    const pxb = W / clip.length
    // Each hit is a short bar in its pad's color, with a thin ink outline.
    const bh = Math.max(2, Math.min(6, rh - 3))
    g.lineWidth = 1
    g.strokeStyle = `${DREAM_CANVAS.ink}B3`
    for (let k = 0; k * pattern.length < clip.length + off; k++) {
      // faint line where the pattern starts again
      if (k > 0) {
        g.fillStyle = DREAM_CANVAS.waveQuiet
        g.fillRect((k * pattern.length - off) * pxb, 0, 1, Hh)
      }
      for (const h of pattern.hits) {
        const x = (k * pattern.length + h.beat - off) * pxb
        if (x < 0 || x >= W) continue
        const y = Math.round(rows.indexOf(h.pad) * rh + (rh - bh) / 2)
        const bw = Math.max(3, (h.length ?? 0.2) * pxb - 1)
        g.fillStyle = PAD_COLORS[h.pad % PAD_COLORS.length]
        g.fillRect(x, y, bw, bh)
        if (bh > 2) g.strokeRect(Math.round(x) + 0.5, y + 0.5, Math.max(1, Math.round(bw) - 1), bh - 1)
      }
    }
  }, [pattern, clip.length, clip.offset, w, project.bpm])

  useEffect(() => {
    const c = canvas.current
    if (!c || !media || !cut || line) return
    const W = Math.min(4000, Math.round(w))
    const H = TRACK_H - 22
    c.width = W
    c.height = H
    const g = c.getContext('2d')!
    g.clearRect(0, 0, W, H)
    g.fillStyle = `${DREAM_CANVAS.wave}E6`
    const audio = sourceAudio(media.buffer, cut)
    const pk = peaksOf(audio)
    const sr = audio.sampleRate
    if (clip.chop) {
      // Chopped: draw each piece where it plays (muted ones faint, colored ones tinted).
      const pps = W / beatsToSeconds(clip.length, project.bpm)
      for (const s of layout(project, arr, clip)) {
        const x0 = (s.at - clip.offset) * pps
        const x1 = (s.at + s.dur - clip.offset) * pps
        if (x1 <= 0 || x0 >= W) continue
        if (s.color) {
          g.fillStyle = s.color
          g.globalAlpha = 0.35
          g.fillRect(x0, 0, x1 - x0, H)
        }
        g.globalAlpha = s.mute ? 0.12 : 1
        g.fillStyle = `${DREAM_CANVAS.wave}E6`
        const sc = sliceCut(project, arr, clip, s)!
        const fwd = sc.start === cut.start + s.from ? !s.reverse : !!s.reverse
        const len = sc.end - sc.start
        const step = len / (x1 - x0)
        for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, x1); x++) {
          const u = ((x - x0) / (x1 - x0)) * len
          const src = fwd ? sc.start + u : sc.end - u
          const m = peakBetween(pk, sr, src, fwd ? src + step : src - step)
          const h = Math.max(1, m * H)
          g.fillRect(x, (H - h) / 2, 1, h)
        }
        g.globalAlpha = 1
        g.fillStyle = `${DREAM_CANVAS.wave}B3`
        if (x0 > 0) g.fillRect(Math.round(x0), 0, 1, H)
      }
      return
    }
    const total = soundSeconds(cut.end - cut.start, sound, song?.bpm ?? null, project.bpm)
    const secPerPx = (clip.length * 60) / project.bpm / W
    const scale = (cut.end - cut.start) / total // played seconds → source seconds
    for (let x = 0; x < W; x++) {
      const t0 = (clip.offset + x * secPerPx) * scale
      if (t0 > cut.end - cut.start) break
      const src = sound.reverse ? cut.end - t0 : cut.start + t0
      const span = secPerPx * scale
      const m = peakBetween(pk, sr, src, sound.reverse ? src - span : src + span)
      const h = Math.max(1, m * H)
      g.fillRect(x, (H - h) / 2, 1, h)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, cut, clip, Math.min(4000, Math.round(w)), project.bpm, soundKey, song?.bpm, clip.chop ? arr.clipSounds : null])

  // A bassline: its notes by height, repeating like it sounds.
  useEffect(() => {
    const c = canvas.current
    if (!c || !line) return
    const W = Math.min(4000, Math.round(w))
    const Hh = TRACK_H - 22
    c.width = W
    c.height = Hh
    const g = c.getContext('2d')!
    g.clearRect(0, 0, W, Hh)
    const pitches = line.notes.map((n) => n.pitch)
    const top = Math.max(...pitches, 0)
    const span = Math.max(6, top - Math.min(...pitches, top))
    const off = secondsToBeats(clip.offset, project.bpm)
    const pxb = W / clip.length
    for (let k = 0; k * line.length < clip.length + off; k++) {
      g.fillStyle = DREAM_CANVAS.waveQuiet
      if (k > 0) g.fillRect((k * line.length - off) * pxb, 0, 1, Hh)
      g.fillStyle = `${DREAM_CANVAS.ink}D9`
      for (const n of line.notes) g.fillRect((k * line.length + n.beat - off) * pxb, 2 + ((top - n.pitch) / span) * (Hh - 8), Math.max(2, n.length * pxb - 1), 4)
    }
  }, [line, clip.length, clip.offset, w, project.bpm])

  const hasFade = fadeInPx > 0.5 || fadeOutPx > 0.5

  return (
    <div
      ref={el}
      data-clip-id={clip.id}
      className={`pl-clip ${pattern || line ? 'take' : ''} ${selected ? 'sel' : ''} ${!cut && !pattern ? 'missing' : ''} ${label ? 'dragging' : ''}`}
      style={{ left: clip.start * ppb, top: top + 2, width: w, height: H, '--c': color, '--s': song?.color ?? 'var(--line-strong)' } as React.CSSProperties}
      onPointerDown={onPointerDown}
      onContextMenu={onContextMenu}
      onDoubleClick={() => (line ? openBass(clip.songId) : useStore.setState({ editing: { level: 'clip', clipId: clip.id }, selectedClips: [clip.id] }))}
      title={`${clipLabel(project, clip)}${linked > 1 ? ` · linked to ${linked - 1} other cop${linked > 2 ? 'ies' : 'y'}` : ''}`}
    >
      {renaming ? (
        <NameField label="Clip name" value={clipLabel(project, clip)} empty onSave={(name) => pl.setClipProps([clip.id], { name: name || undefined })} onDone={onRenameDone} />
      ) : (
        <span className="pl-clip-name">
          {clipLabel(project, clip)}
          {linked > 1 && <span className="pl-linked">∞{linked}</span>}
        </span>
      )}
      <canvas ref={canvas} className="pl-clip-wave" />
      {hasFade && (
        <svg className="pl-fade-shade" width={w} height={H} aria-hidden>
          {fadeInPx > 0.5 && <polygon points={`0,0 ${fadeInPx},0 0,${H}`} />}
          {fadeOutPx > 0.5 && <polygon points={`${w},0 ${w - fadeOutPx},0 ${w},${H}`} />}
        </svg>
      )}
      {/* On a short clip they would leave nothing to grab it by. */}
      {w >= 40 && (
        <>
          <div className="pl-fade-handle in" style={{ left: Math.min(fadeInPx, Math.max(0, w - 24)) }} onPointerDown={(e) => onFadeDown(e, 'in')} title="Drag to fade in" />
          <div className="pl-fade-handle out" style={{ right: Math.min(fadeOutPx, Math.max(0, w - 24)) }} onPointerDown={(e) => onFadeDown(e, 'out')} title="Drag to fade out" />
        </>
      )}
      {label && <span className="pl-clip-label">{label}</span>}
    </div>
  )
}

/** The window a double-click on a clip opens: everything you can do with it, its color and its sound. */
export function ClipInspector() {
  const editing = useStore((s) => s.editing)
  const project = useStore((s) => s.project)
  const arr = useArrangement()
  const [, copied] = useState(0) // copied effects aren't in the store: draw again so Paste turns on
  if (editing?.level !== 'clip') return null
  const clip = arr.clips.find((c) => c.id === editing.clipId)
  if (!clip) return null
  const linked = pl.linkedCount(arr, clip)
  const ids = [clip.id]
  const take = clip.patternId ? project.patterns.find((x) => x.id === clip.patternId) : undefined
  const split = () => {
    const t = useStore.getState().playhead
    const on = t > clip.start + 0.01 && t < clip.start + clip.length - 0.01
    pl.splitClips(ids, on ? t : clip.start + clip.length / 2)
  }
  const isBass = project.songs.some((s) => s.id === clip.songId && s.bass)
  const color = clip.color ?? PAD_COLORS[clip.pad]
  const label = clipLabel(project, { ...clip, name: undefined })
  return (
    <section className="panel clip-inspector">
      <SoundHeader
        win="clip"
        color={color}
        name={clip.name ?? ''}
        placeholder={label}
        onName={(v) => pl.setClipProps(ids, { name: v || undefined }, `clipname-${clip.id}`)}
        seconds={beatsToSeconds(clip.length, project.bpm)}
        songId={clip.songId}
        at={{ level: 'clip', clipId: clip.id }}
        onExport={() => void withBusy(async () => download(wavBlob(await renderMix({ clip: clip.id })), `${clip.name ?? label}.wav`))}
        remove={{ label: 'Delete', title: tip('Delete this clip', 'playlist.delete'), run: () => pl.deleteClips(ids) }}
      />
      <div className="clip-actions">
        {take ? (
          <Button look="main" onClick={() => useStore.setState(take.piano ? { patternId: take.id, piano: take.id, editing: null } : { patternId: take.id, takeEditor: true })} title={take.piano ? 'Open the piano' : 'Open the take'}>
            Edit notes
          </Button>
        ) : isBass ? (
          <Button look="main" onClick={() => openBass(clip.songId)} title="Open the Bass window">
            Edit notes
          </Button>
        ) : (
          <Button look="main" onClick={() => useStore.setState({ chopClip: clip.id, selectedClips: ids })} title="Cut it into pieces and move them around">
            Chop
          </Button>
        )}
        <Button onClick={() => void previewClip(clip).catch(() => {})} title="Play this clip">
          Play
        </Button>
        <Button onClick={split} title="Cut it in two at the playhead, or in the middle if the playhead isn't on it">
          Split
        </Button>
        <Button onClick={() => pl.duplicateClips(ids)} title={tip('Duplicate', 'playlist.duplicate')}>
          Duplicate
        </Button>
        <Button onClick={() => pl.copyClips(ids)} title={tip('Copy', 'playlist.copy')}>
          Copy
        </Button>
        <Button disabled={!pl.clipHasFx(arr, clip)} onClick={() => (pl.copyClipFx(clip.id), copied((n) => n + 1))} title="Copy this clip's effects">
          Copy effects
        </Button>
        <Button disabled={!pl.hasFxClipboard()} onClick={() => pl.pasteClipFx(ids)} title="Put the copied effects on this clip">
          Paste effects
        </Button>
        {linked > 1 && (
          <Button onClick={() => pl.makeUnique(ids)} title={`Linked to ${linked - 1} cop${linked > 2 ? 'ies' : 'y'}: sound changes here also change them. Click to give this clip its own sound.`}>
            Make unique
          </Button>
        )}
        <Swatches colors={PAD_COLORS} value={color} onPick={(c) => pl.setClipProps(ids, { color: c })} />
      </div>
      <SoundEditor all level="clip" clipId={clip.id} songId={clip.songId} />
    </section>
  )
}

/** The tempo as a number to type. What is typed stays as it is until it is a tempo (40 to 240), or until you are done. */
function TempoField({ bpm }: { bpm: number }) {
  const [text, setText] = useState<string | null>(null)
  const apply = (v: number) =>
    useStore.getState().update((p) => {
      p.bpm = v
    }, 'bpm')
  return (
    <input
      type="number"
      min={40}
      max={240}
      value={text ?? Math.round(bpm)}
      aria-label="Tempo in BPM"
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setText(e.target.value)
        const v = Number(e.target.value)
        if (v >= 40 && v <= 240) apply(v)
      }}
      onBlur={() => {
        const v = Number(text)
        if (v) apply(clamp(v, 40, 240))
        setText(null)
        useStore.getState().endGesture()
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}
