import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { peakBetween, peaksOf } from '../audio/peaks'
import { bassPosition, hearNote, useBassPlay } from '../audio/bassPlay'
import { HIGH, LOW, STEP, bassKey, putNote, touches } from '../project/bassIdeas'
import { lineKicks } from '../project/duck'
import { setBass, setKick, setLock, setNotes, toggleKick } from '../project/bass'
import { NOTE_NAMES } from '../project/notes'
import { inScale, isBlack, snapToScale } from '../project/piano'
import { uid } from '../project/sound'
import type { BassNote, Id, Song } from '../project/types'
import { BPB, clamp } from '../project/util'
import { DREAM_CANVAS, useStore } from '../store'
import { drag } from '../ui/drag'
import { Icon } from '../ui/icons'
import { useWheelZoom, wheelPan } from '../ui/zoom'

const ROW = 13
/** Width of the names on the left, and the heights of the chop, the locks and the kicks (also in Bass.css). */
const LEFT = 52
const WAVE_H = 46
const ROWS = Array.from({ length: HIGH - LOW + 1 }, (_, i) => HIGH - i)
const mod12 = (n: number) => ((n % 12) + 12) % 12
const nameOf = (pitch: number) => `${NOTE_NAMES[mod12(pitch)]}${Math.floor(pitch / 12) - 1}`

type Props = {
  song: Song
  /** The chop as it loops under the bass. */
  wave: AudioBuffer | null
  /** The chop's root note in each half bar. */
  roots: number[]
  sel: Id | null
  onSel: (id: Id | null) => void
  /** Notes an accident just changed. */
  fresh: ReadonlySet<Id>
}

/** The chop, the locks, the kicks and the notes above each other, on one time line. */
export function BassRoll({ song, wave, roots, sel, onSel, fresh }: Props) {
  const bass = song.bass!
  const project = useStore((s) => s.project)
  const playing = useBassPlay((s) => s.playing === song.id)
  const box = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(600)
  /** Pixels per beat. null: the whole line fits. */
  const [zoomed, setZoomed] = useState<number | null>(null)
  const fit = Math.max(24, room / bass.length)
  const ppb = Math.max(fit, zoomed ?? 0)
  const width = bass.length * ppb
  const lastLen = useRef(0.5)
  const key = bassKey(song.key)
  const kicks = useMemo(() => lineKicks(project, bass), [project, bass])
  const beats = Array.from({ length: bass.length }, (_, i) => i)

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setRoom(el.clientWidth - LEFT)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // Start where the notes are.
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const pitches = bass.notes.map((n) => n.pitch)
    const mid = pitches.length ? (Math.min(...pitches) + Math.max(...pitches)) / 2 : 36
    el.scrollTop = (HIGH - mid + 0.5) * ROW - (el.clientHeight - WAVE_H - 40) / 2
    setZoomed(null)
  }, [song.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useWheelZoom(box, { scale: ppb, min: fit, max: 240, onScale: (v) => setZoomed(v <= fit * 1.001 ? null : v), left: LEFT })

  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const W = Math.min(4000, Math.round(width))
    c.width = W
    c.height = WAVE_H
    const g = c.getContext('2d')!
    g.clearRect(0, 0, W, WAVE_H)
    if (!wave) return
    g.fillStyle = `${DREAM_CANVAS.wave}E6`
    const pk = peaksOf(wave)
    const top = Math.max(0.05, peakBetween(pk, wave.sampleRate, 0, wave.duration))
    const step = wave.duration / W
    for (let x = 0; x < W; x++) {
      const h = Math.max(1, (peakBetween(pk, wave.sampleRate, x * step, (x + 1) * step) / top) * (WAVE_H - 6))
      g.fillRect(x, (WAVE_H - h) / 2, 1, h)
    }
  }, [wave, width])

  useEffect(() => {
    const el = head.current
    if (!el || !playing) return
    let raf = 0
    const tick = () => {
      const b = bassPosition()
      el.style.display = b === null ? 'none' : 'block'
      if (b !== null) el.style.transform = `translateX(${b * ppb}px)`
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      el.style.display = 'none'
    }
  }, [playing, ppb])

  const at = (e: { clientX: number; clientY: number }) => {
    const r = grid.current!.getBoundingClientRect()
    return { beat: clamp((e.clientX - r.left) / ppb, 0, bass.length - 1e-3), pitch: clamp(HIGH - Math.floor((e.clientY - r.top) / ROW), LOW, HIGH) }
  }
  /** Notes land in the key. With Alt they go anywhere. */
  const inKey = (pitch: number, free: boolean) => (free ? pitch : clamp(snapToScale(pitch, key.root, key.scale), LOW, HIGH))
  const idAt = (t: EventTarget | null) => (t as HTMLElement | null)?.closest?.<HTMLElement>('[data-bass-note]')?.dataset.bassNote

  function onDown(e: React.PointerEvent) {
    if (wheelPan(e, box.current)) return
    // A knob turned before lets go of the arrow keys: they move the note now.
    ;(document.activeElement as HTMLElement | null)?.blur()
    const now = bass.notes
    const hit = idAt(e.target)
    const step = `bassnote-${Date.now()}`
    if (e.button === 2) {
      const gone = new Set<Id>()
      const erase = (id: Id | undefined) => {
        if (!id || gone.has(id)) return
        gone.add(id)
        setNotes(song.id, now.filter((n) => !gone.has(n.id)), step)
      }
      erase(hit)
      drag((ev) => erase(idAt(document.elementFromPoint(ev.clientX, ev.clientY))))
      return
    }
    if (e.button !== 0) return
    e.preventDefault()
    const p = at(e)
    let note = now.find((n) => n.id === hit)
    const others = now.filter((n) => n !== note)
    const made = !note
    if (!note) {
      note = { id: uid(), beat: Math.floor(p.beat / STEP + 1e-6) * STEP, length: 0, pitch: inKey(p.pitch, e.altKey), v: 0.85 }
      note.length = Math.min(lastLen.current, bass.length - note.beat)
      setNotes(song.id, putNote(others, note, bass.length), step)
    }
    onSel(note.id)
    void hearNote(song.id, note.pitch)
    const base: BassNote = note
    const rect = (e.target as HTMLElement).getBoundingClientRect()
    const size = !made && e.clientX > rect.right - Math.min(8, rect.width / 3)
    let pitch = base.pitch
    if (size || !made) lastLen.current = base.length
    drag(
      (ev) => {
        const q = at(ev)
        const by = Math.round((q.beat - p.beat) / STEP) * STEP
        let next: BassNote
        if (size) next = { ...base, length: clamp(Math.round((base.beat + base.length + by) / STEP) * STEP - base.beat, STEP, bass.length - base.beat) }
        else {
          // Moving up and down follows the key; moving sideways alone keeps a note from outside it.
          const up = q.pitch - p.pitch
          next = { ...base, beat: clamp(base.beat + by, 0, bass.length - STEP), pitch: up ? inKey(clamp(base.pitch + up, LOW, HIGH), ev.altKey) : base.pitch }
        }
        setNotes(song.id, putNote(others, next, bass.length), step)
        if (next.pitch !== pitch) void hearNote(song.id, (pitch = next.pitch))
        if (size) lastLen.current = next.length
      },
    )
  }

  /** Paint locks: the first beat decides whether the others get locked or opened. */
  function onLock(e: React.PointerEvent, beat: number) {
    if (e.button !== 0) return
    const on = !bass.locks.includes(beat)
    const step = `basslock-${Date.now()}`
    setLock(song.id, beat, on, step)
    let last = beat
    drag((ev) => {
      const b = Math.floor(at(ev).beat)
      for (let i = Math.min(b, last); i <= Math.max(b, last); i++) setLock(song.id, i, on, step)
      last = b
    })
  }
  function onKick(e: React.PointerEvent) {
    if (e.button !== 0) return
    const beat = Math.floor(at(e).beat / STEP + 1e-6) * STEP
    if (toggleKick(song.id, beat)) return
    // A take played in by hand can't be changed by steps: the kicks become this bass's own.
    setKick(song.id, { hits: lineKicks(project, bass) })
    toggleKick(song.id, beat)
  }

  const lines = {
    backgroundImage: `repeating-linear-gradient(90deg, var(--grid-bar) 0 2px, transparent 2px ${ppb * BPB}px), repeating-linear-gradient(90deg, var(--grid-beat) 0 1px, transparent 1px ${ppb}px)${ppb * STEP >= 7 ? `, repeating-linear-gradient(90deg, var(--grid-fine) 0 1px, transparent 1px ${ppb * STEP}px)` : ''}`,
  }
  const y = (pitch: number) => (HIGH - pitch) * ROW
  const slides = bass.p.glide > 0.005 ? bass.notes.filter((n, i) => touches(bass.notes[i - 1], n)).map((n) => ({ n, from: bass.notes[bass.notes.indexOf(n) - 1] })) : []

  return (
    <div className="bass-roll" ref={box} onContextMenu={(e) => e.preventDefault()}>
      <div className="bass-inner" style={{ width: LEFT + width }}>
        <div className="bass-top">
          <div className="bass-line wave">
            <span className="bass-name">Chop</span>
            <div className="bass-wave" style={{ width }}>
              <canvas ref={canvas} style={{ width, height: WAVE_H }} />
              {roots.slice(0, bass.length / 2).map((r, i) =>
                i && roots[i - 1] === r && (i * 2) % BPB ? null : (
                  <i key={i} style={{ left: i * 2 * ppb }} title="The root note of the chop here">
                    {NOTE_NAMES[mod12(r)]}
                  </i>
                ),
              )}
            </div>
          </div>
          <div className="bass-line">
            <span className="bass-name">Lock</span>
            <div className="bass-locks" style={{ width }}>
              {beats.map((b) => {
                const on = bass.locks.includes(b)
                return (
                  <button
                    key={b}
                    type="button"
                    className={on ? 'on' : ''}
                    aria-pressed={on}
                    aria-label={`Lock beat ${b + 1}`}
                    title={on ? 'Locked: Reroll and Surprise leave this beat alone' : 'Lock this beat (drag for more)'}
                    onPointerDown={(e) => onLock(e, b)}
                    onClick={(e) => e.detail === 0 && setLock(song.id, b, !on)}
                  >
                    {on && <Icon size={11} d="M4 7.5h8V13H4zM5.5 7.5V5.2a2.5 2.5 0 0 1 5 0v2.3" />}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="bass-line">
            <span className="bass-name">Kick</span>
            <div className="bass-kicks" style={{ width, ...lines }} onPointerDown={onKick} title="The kicks. Click to add or remove one">
              {kicks.map((k) => (
                <i key={k} style={{ left: k * ppb }} />
              ))}
            </div>
          </div>
        </div>
        <div className="bass-notes">
          <div className="bass-keys">
            {ROWS.map((n) => (
              <button
                key={n}
                type="button"
                tabIndex={-1}
                className={`${isBlack(n) ? 'black' : ''} ${inScale(n, key.root, key.scale) ? '' : 'out'} ${mod12(n) === key.root ? 'root' : ''}`}
                style={{ height: ROW }}
                onPointerDown={(e) => e.button === 0 && void hearNote(song.id, n)}
                title={nameOf(n)}
                aria-label={nameOf(n)}
              >
                {(mod12(n) === key.root || mod12(n) === 0) && nameOf(n)}
              </button>
            ))}
          </div>
          <div className="bass-grid" ref={grid} style={{ width, height: ROWS.length * ROW }} onPointerDown={onDown}>
            {ROWS.map((n) => (
              <i key={n} className={`row ${inScale(n, key.root, key.scale) ? '' : 'out'} ${mod12(n) === key.root ? 'root' : ''}`} style={{ top: y(n), height: ROW }} />
            ))}
            <i className="lines" style={lines} />
            {kicks.map((k) => (
              <i key={k} className="kick" style={{ left: k * ppb, width: ppb * STEP }} />
            ))}
            {bass.locks.map((b) => (
              <i key={b} className="locked" style={{ left: b * ppb, width: ppb }} />
            ))}
            {slides.length > 0 && (
              <svg className="slides" width={width} height={ROWS.length * ROW} aria-hidden>
                {slides.map(({ n, from }) => {
                  const x = n.beat * ppb
                  const w = Math.min(14, n.length * ppb * 0.6)
                  const [a, b] = [y(from.pitch) + ROW / 2, y(n.pitch) + ROW / 2]
                  return <path key={n.id} d={`M${x - 2} ${a}C${x + w / 2} ${a} ${x} ${b} ${x + w} ${b}`} />
                })}
              </svg>
            )}
            {bass.notes.map((n) => (
              <div
                key={n.id}
                data-bass-note={n.id}
                className={`note ${sel === n.id ? 'sel' : ''} ${fresh.has(n.id) ? 'fresh' : ''}`}
                style={{ left: n.beat * ppb, top: y(n.pitch), width: Math.max(4, n.length * ppb - 1), height: ROW - 1, '--v': n.v } as React.CSSProperties}
                title={`${nameOf(n.pitch)}. Drag to move, its end to make it longer, right-click to delete`}
              >
                {n.length * ppb > 24 && <span>{nameOf(n.pitch)}</span>}
              </div>
            ))}
            <div className="head" ref={head} />
          </div>
        </div>
      </div>
    </div>
  )
}

/** Arrow keys and Delete for the chosen note. */
export function bassKeys(song: Song, sel: Id | null, onSel: (id: Id | null) => void) {
  const bass = song.bass!
  const note = bass.notes.find((n) => n.id === sel)
  const key = bassKey(song.key)
  const change = (fn: (n: BassNote) => BassNote) => () => {
    if (!note) return false
    const next = fn(note)
    setNotes(song.id, putNote(bass.notes, next, bass.length), 'bass-arrows')
    if (next.pitch !== note.pitch) void hearNote(song.id, next.pitch)
  }
  /** The next note of the key in a direction. */
  const walk = (dir: 1 | -1) =>
    change((n) => {
      for (let p = n.pitch + dir; p >= LOW && p <= HIGH; p += dir) if (inScale(p, key.root, key.scale)) return { ...n, pitch: p }
      return n
    })
  const octave = (by: number) => change((n) => (n.pitch + by >= LOW && n.pitch + by <= HIGH ? { ...n, pitch: n.pitch + by } : n))
  const shift = (by: number) => change((n) => ({ ...n, beat: clamp(n.beat + by, 0, bass.length - STEP) }))
  return {
    'bass.up': walk(1),
    'bass.down': walk(-1),
    'bass.octUp': octave(12),
    'bass.octDown': octave(-12),
    'bass.left': shift(-STEP),
    'bass.right': shift(STEP),
    'bass.delete': () => {
      if (!note) return false
      setBass(song.id, (b) => {
        b.notes = b.notes.filter((n) => n.id !== note.id)
        b.idea.touched = true
      })
      onSel(null)
    },
    'bass.deselect': () => (note ? onSel(null) : false),
  } as const
}
