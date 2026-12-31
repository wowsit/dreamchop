import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { produce } from 'immer'
import { PAD_COLORS, useStore, type Hit, type Id } from '../store'
import { resolvePad, uid } from '../project/sound'
import * as pat from '../project/patterns'
import * as pn from '../project/piano'
import { padTune, playNote, prepareNotes } from '../audio/engine'
import { patternPosition, runningPatternId, togglePatternPlay } from '../audio/recorder'
import { stopPlaylist } from '../audio/transport'
import { PlayIcon, StopIcon } from './Waveform'
import { WinTools } from './Deck'
import './PianoRoll.css'

const ROW = 14
const LOW = -36
const HIGH = 36
const BPB = 4
const GRIDS: { v: number; name: string }[] = [
  { v: 4, name: 'Bar' },
  { v: 1, name: '1/4' },
  { v: 0.5, name: '1/8' },
  { v: 1 / 3, name: '1/8 T' },
  { v: 0.25, name: '1/16' },
  { v: 1 / 6, name: '1/16 T' },
  { v: 0.125, name: '1/32' },
]

/** Computer keys as two piano rows (by key position, so it works on QWERTZ too): Z… is the lower octave, Q… the upper. */
const KEYMAP: Record<string, number> = {
  KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5, KeyG: 6, KeyB: 7, KeyH: 8, KeyN: 9, KeyJ: 10, KeyM: 11, Comma: 12, KeyL: 13, Period: 14,
  KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17, Digit5: 18, KeyT: 19, Digit6: 20, KeyY: 21, Digit7: 22, KeyU: 23, KeyI: 24, Digit9: 25, KeyO: 26, Digit0: 27, KeyP: 28,
}

/** With a scale on, the white-key rows play the scale's notes one after another (no wrong notes). */
const WHITE_LOW = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period']
const WHITE_HIGH = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP']
function keyNote(code: string, octave: number, root: number, scale: string): number | null {
  if (scale === 'off') return KEYMAP[code] !== undefined ? octave + KEYMAP[code] : null
  const steps = pn.SCALES[scale].steps
  let d = WHITE_LOW.indexOf(code)
  if (d < 0) {
    const u = WHITE_HIGH.indexOf(code)
    if (u < 0) return null
    d = u + steps.length
  }
  return octave + root + steps[d % steps.length] + 12 * Math.floor(d / steps.length)
}

const typing = (el: EventTarget | null) => {
  const e = el as HTMLElement | null
  return !!e && (e.isContentEditable || (e.tagName === 'INPUT' && (e as HTMLInputElement).type !== 'range' && (e as HTMLInputElement).type !== 'checkbox') || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT')
}

/** Notes copied with Ctrl+C (shared by every piano take, so you can copy from one into another). */
let clipboard: Hit[] = []
/** Pad notes already detected (take:pad → semitones from C4, or null = no clear note), so it runs once. */
const detected = new Map<string, number | null>()
/** The pad note select: C1 … B6. */
const TUNES = Array.from({ length: 72 }, (_, i) => i - 36)
const CHANCES = [1, 0.75, 0.5, 0.25]
const pc = (n: number) => ((n % 12) + 12) % 12

type Drag =
  | { kind: 'move' | 'size'; x0: number; n0: number; base: Hit[]; key: string; lastN: number }
  | { kind: 'box'; x0: number; y0: number; x1: number; y1: number; add: Set<Id> }
  | { kind: 'erase'; key: string }

export function PianoRoll() {
  const id = useStore((s) => s.piano)
  const take = useStore((s) => s.project.patterns.find((x) => x.id === s.piano))
  const project = useStore((s) => s.project)
  const playing = useStore((s) => s.playing)
  const [chord, setChord] = useState('single')
  const [grid, setGrid] = useState(0.25)
  const [ppb, setPpb] = useState(56) // pixels per beat
  const [sel, setSel] = useState<Set<Id>>(new Set())
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [held, setHeld] = useState<Set<number>>(new Set())
  const [octave, setOctave] = useState(-12)
  const [rec, setRec] = useState(false)
  const [rhythm, setRhythm] = useState('')
  const [ghosts, setGhosts] = useState(true)
  const media = useStore((s) => s.media)
  const idea = useRef<{ ids: Id[]; seed: number }>({ ids: [], seed: 1 })
  /** Editing keys (Delete, arrows, Ctrl+A/B) only act here when you last clicked in the piano. */
  const active = useRef(true)
  const root0 = useRef<HTMLDivElement>(null)
  const laneInner = useRef<HTMLDivElement>(null)
  const lastLen = useRef(1)
  const drag = useRef<Drag | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const gridEl = useRef<HTMLDivElement>(null)
  const headEl = useRef<HTMLDivElement>(null)

  const bank = take?.bank
  const pad = take?.piano?.pad ?? 0
  const padRes = bank ? resolvePad(project, bank, pad) : null
  const tuneKey = `${id}:${pad}`
  /** Which real note the pad's own note is (semitones from C4). */
  const tuneSet = take?.piano?.tune
  const tune = tuneSet ?? detected.get(tuneKey) ?? 0
  // The scale root follows the song's key until you pick one.
  const root = take?.piano?.root ?? pn.keyRoot(padRes?.song.key, tune) ?? 0
  const scale = take?.piano?.scale ?? 'off'
  /** For chords while no scale is chosen: the song's own. */
  const songScale = scale !== 'off' ? scale : pn.parseKey(padRes?.song.key)?.minor ? 'minor' : 'major'
  const length = take?.length ?? BPB
  const hits = useMemo(() => take?.hits ?? [], [take])
  const running = playing && runningPatternId() === id

  // The take's sound: render the nearby notes ahead of time, so keys play the real pitch quickly.
  const padSig = bank ? JSON.stringify(resolvePad(project, bank, pad)?.patches ?? null) : ''
  useEffect(() => {
    if (bank) void prepareNotes(bank, pad, Math.min(-12, octave), Math.max(12, octave + 28))
  }, [bank, pad, padSig, octave])

  // Find the real note of the pad's sound once, and keep it on the take (so names stay the same).
  const hasMedia = !!(padRes && media[padRes.song.id])
  useEffect(() => {
    if (!bank || !id || tuneSet !== undefined || !hasMedia) return
    let gone = false
    const save = (t: number) => {
      // Not an undo step: it is what the sound is, not an edit.
      useStore.setState((st) => ({
        project: produce(st.project, (p) => {
          const x = p.patterns.find((y) => y.id === id)
          if (x?.piano && x.piano.pad === pad && x.piano.tune === undefined) x.piano.tune = t
        }),
      }))
    }
    const known = detected.get(tuneKey)
    if (known !== undefined) {
      if (known !== null) save(known)
      return
    }
    void padTune(bank, pad).then((t) => {
      if (gone) return
      detected.set(tuneKey, t)
      if (t !== null) save(t)
    })
    return () => {
      gone = true
    }
  }, [bank, id, pad, tuneSet, hasMedia, tuneKey])

  useEffect(() => {
    const on = (e: PointerEvent) => (active.current = !!root0.current?.contains(e.target as Node))
    window.addEventListener('pointerdown', on, true)
    return () => window.removeEventListener('pointerdown', on, true)
  }, [])

  // Start with the pad's own note in the middle of the view.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = HIGH * ROW + ROW / 2 - el.clientHeight / 2
  }, [id])

  // Playhead.
  useEffect(() => {
    if (!running) return
    let raf = 0
    const tick = () => {
      const b = patternPosition()
      if (headEl.current) {
        headEl.current.style.display = b === null ? 'none' : 'block'
        if (b !== null) headEl.current.style.transform = `translateX(${b * ppb}px)`
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      if (headEl.current) headEl.current.style.display = 'none'
    }
  }, [running, ppb])

  const edit = (recipe: (p: NonNullable<typeof take>) => void, key?: string) => id && pat.updatePattern(id, recipe, key)
  const setPiano = (patch: Partial<{ pad: number; root: number; scale: string; tune: number }>) =>
    edit((p) => {
      const was = p.piano ?? { pad: 0 }
      p.piano = { ...was, ...patch }
      if (patch.pad !== undefined && patch.pad !== was.pad) {
        for (const h of p.hits) h.pad = patch.pad
        // Another sound: find its note again (a scale root you picked keeps its real note).
        if (p.piano.root !== undefined) p.piano.root = pc(p.piano.root + tune - (detected.get(`${id}:${patch.pad}`) ?? 0))
        delete p.piano.tune
      }
      // Correcting the pad note keeps the scale on the same real notes.
      if (patch.tune !== undefined && p.piano.root !== undefined) p.piano.root = pc(p.piano.root + tune - patch.tune)
    })
  /** The selected notes, or every note when none is selected. */
  const target = () => (sel.size ? hits.filter((h) => sel.has(h.id)) : hits)
  /** Replace some notes with changed ones (same ids) and add new ones. */
  const apply = (changed: Hit[], removeIds: Id[] = [], key?: string) =>
    edit((p) => {
      const byId = new Map(changed.map((h) => [h.id, h]))
      p.hits = p.hits.filter((h) => !removeIds.includes(h.id)).map((h) => byId.get(h.id) ?? h)
      for (const h of changed) if (!p.hits.some((x) => x.id === h.id)) p.hits.push(h)
      for (const h of p.hits) {
        h.beat = Math.max(0, h.beat)
        h.pitch = Math.max(LOW, Math.min(HIGH, h.pitch ?? 0))
      }
      p.hits.sort((a, b) => a.beat - b.beat)
      // Only the notes just changed can make the take longer (so making it shorter sticks).
      const end = Math.max(0, ...changed.map((h) => h.beat + (h.length ?? 0)))
      if (end > p.length + 1e-6) p.length = Math.ceil(end / BPB) * BPB
    }, key)

  const audition = (n: number, beats = 0.5) => {
    if (!bank) return
    const stop = playNote(bank, pad, n)
    setTimeout(stop, Math.max(120, Math.min(1500, (beats * 60000) / project.bpm)))
  }

  // Live playing (and recording while the take plays) from the computer keyboard. While the piano is
  // open its keys come first: you don't play pads and piano at the same time.
  const live = useRef(new Map<string, { stops: (() => void)[]; notes: number[]; recIds: Id[]; beat: number }>())
  const state = useRef({ hits, sel, grid, octave, chord, root, scale, songScale, bank, pad, rec, running, length })
  state.current = { hits, sel, grid, octave, chord, root, scale, songScale, bank, pad, rec, running, length }
  /** Where Ctrl+V puts notes: at the playhead while the take plays, else right after the selection (or after the copied notes). */
  const pasteBeat = (s: typeof state.current) => {
    const pos = s.running ? patternPosition() : null
    if (pos !== null) return Math.round(pos / s.grid) * s.grid
    const from = s.sel.size ? s.hits.filter((h) => s.sel.has(h.id)) : clipboard
    if (!from.length) return 0
    const start = Math.min(...from.map((h) => h.beat))
    const end = Math.max(...from.map((h) => h.beat + (h.length ?? s.grid)))
    // Selected notes: paste right where they end. The copied notes again: one copy-length later.
    return s.sel.size ? Math.ceil(end / s.grid - 1e-6) * s.grid : start + Math.max(s.grid, Math.ceil((end - start) / s.grid - 1e-6) * s.grid)
  }
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (typing(e.target)) return
      const s = state.current
      const ctrl = e.ctrlKey || e.metaKey
      const k = e.key
      const mine = active.current
      const picked = () => (s.sel.size ? s.hits.filter((h) => s.sel.has(h.id)) : [])
      if (mine && ctrl && k.toLowerCase() === 'a') {
        e.preventDefault()
        e.stopPropagation()
        return setSel(new Set(s.hits.map((h) => h.id)))
      }
      if (mine && ctrl && k.toLowerCase() === 'b') {
        e.preventDefault()
        e.stopPropagation()
        const copies = pn.duplicate(s.sel.size ? picked() : s.hits, s.grid)
        if (copies.length) {
          apply(copies)
          setSel(new Set(copies.map((h) => h.id)))
        }
        return
      }
      if (mine && ctrl && (k.toLowerCase() === 'c' || k.toLowerCase() === 'x') && s.sel.size) {
        e.preventDefault()
        e.stopPropagation()
        clipboard = picked().map((h) => ({ ...h }))
        if (k.toLowerCase() === 'x') {
          apply([], [...s.sel])
          setSel(new Set())
        }
        return
      }
      if (mine && ctrl && k.toLowerCase() === 'v' && clipboard.length) {
        e.preventDefault()
        e.stopPropagation()
        const added = pn.pasteAt(clipboard, pasteBeat(s), s.pad)
        apply(added)
        return setSel(new Set(added.map((h) => h.id)))
      }
      if (ctrl || e.altKey) return
      if (mine && e.shiftKey && e.code === 'KeyM' && s.sel.size) {
        e.preventDefault()
        e.stopPropagation()
        return apply(pn.toggleMute(picked()))
      }
      if (mine && (k === 'Delete' || k === 'Backspace') && s.sel.size) {
        e.preventDefault()
        e.stopPropagation()
        apply([], [...s.sel])
        return setSel(new Set())
      }
      if (mine && (k === 'ArrowUp' || k === 'ArrowDown') && s.sel.size) {
        e.preventDefault()
        e.stopPropagation()
        return apply(pn.transpose(picked(), (k === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1)), [], 'piano-arrows')
      }
      if (mine && (k === 'ArrowLeft' || k === 'ArrowRight') && s.sel.size) {
        e.preventDefault()
        e.stopPropagation()
        const d = (k === 'ArrowRight' ? 1 : -1) * s.grid
        return apply(picked().map((h) => ({ ...h, beat: h.beat + d })), [], 'piano-arrows')
      }
      if (mine && k === 'Escape' && s.sel.size) {
        e.stopPropagation()
        return setSel(new Set())
      }
      if (e.code === 'Minus' || e.code === 'Equal') {
        e.preventDefault()
        e.stopPropagation()
        return setOctave((o) => Math.max(-36, Math.min(12, o + (e.code === 'Equal' ? 12 : -12))))
      }
      const n0 = keyNote(e.code, s.octave, s.root, s.scale)
      if (KEYMAP[e.code] === undefined || !s.bank) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat || live.current.has(e.code) || n0 === null) return
      const notes = pn.chordNotes(n0, s.chord, s.root, s.songScale).filter((n) => n >= LOW && n <= HIGH)
      const stops = notes.map((n) => playNote(s.bank!, s.pad, n))
      setHeld((h) => new Set([...h, ...notes]))
      let recIds: Id[] = []
      let beat = 0
      const pos = s.rec && s.running ? patternPosition() : null
      if (pos !== null) {
        beat = (Math.round(pos / s.grid) * s.grid) % s.length
        const added = notes.map((n) => ({ id: uid(), pad: s.pad, beat, pitch: n, length: s.grid }))
        recIds = added.map((h) => h.id)
        // Playing the same note again on the next round replaces it instead of stacking a copy.
        const same = s.hits.filter((h) => Math.abs(h.beat - beat) < 1e-3 && notes.includes(h.pitch ?? 0)).map((h) => h.id)
        apply(added, same, `piano-rec-${e.code}`)
      }
      live.current.set(e.code, { stops, notes, recIds, beat })
    }
    const up = (e: KeyboardEvent) => {
      const l = live.current.get(e.code)
      if (!l) return
      e.stopPropagation()
      live.current.delete(e.code)
      l.stops.forEach((f) => f())
      setHeld((h) => new Set([...h].filter((n) => !l.notes.includes(n))))
      const s = state.current
      const pos = l.recIds.length ? patternPosition() : null
      if (pos !== null && id) {
        const len = Math.max(s.grid, Math.round((((pos - l.beat) % s.length) + s.length) % s.length / s.grid) * s.grid)
        pat.updatePattern(id, (p) => {
          for (const h of p.hits) if (l.recIds.includes(h.id)) h.length = len
        }, `piano-rec-${e.code}`)
        useStore.getState().endGesture()
      }
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      for (const l of live.current.values()) l.stops.forEach((f) => f())
      live.current.clear()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  // Ctrl + wheel zooms (at the mouse), Alt + wheel changes a note's volume. A native listener, so the page doesn't zoom too.
  const wheel = useRef<(e: WheelEvent) => void>(() => {})
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const on = (e: WheelEvent) => wheel.current(e)
    el.addEventListener('wheel', on, { passive: false })
    return () => el.removeEventListener('wheel', on)
  }, [id])

  if (!take || !take.piano || !bank) return null

  const scaleOn = scale !== 'off'
  const pads = Array.from({ length: 16 }, (_, i) => ({ i, r: resolvePad(project, bank, i) })).filter((x) => x.r)
  // Two bars past the end, so a click there makes the take longer.
  const width = (Math.max(length, BPB) + 2 * BPB) * ppb
  const rows = HIGH - LOW + 1
  const color = PAD_COLORS[pad % PAD_COLORS.length]

  const at = (e: { clientX: number; clientY: number }) => {
    const r = gridEl.current!.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    return { x, y, beat: Math.max(0, x / ppb), n: HIGH - Math.floor(y / ROW) }
  }

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 2) return
    const p = at(e)
    const noteEl = (e.target as HTMLElement).closest('[data-note]') as HTMLElement | null
    const hid = noteEl?.dataset.note
    gridEl.current!.setPointerCapture(e.pointerId)
    if (e.button === 2) {
      if (hid) apply([], [hid], 'piano-erase')
      drag.current = { kind: 'erase', key: 'piano-erase' }
      return
    }
    if (hid) {
      const h = hits.find((x) => x.id === hid)!
      let next = sel
      if (e.shiftKey) {
        next = new Set(sel)
        if (next.has(hid)) next.delete(hid)
        else next.add(hid)
      } else if (!sel.has(hid)) next = new Set([hid])
      setSel(next)
      const r = noteEl!.getBoundingClientRect()
      const kind = e.clientX > r.right - Math.min(7, r.width / 3) ? 'size' : 'move'
      drag.current = { kind, x0: p.beat, n0: p.n, base: hits.filter((x) => next.has(x.id)), key: `piano-${kind}-${Date.now()}`, lastN: 0 }
      if (kind === 'move') audition(h.pitch ?? 0, h.length)
      return
    }
    if (e.shiftKey || e.ctrlKey) {
      drag.current = { kind: 'box', x0: p.x, y0: p.y, x1: p.x, y1: p.y, add: e.shiftKey ? new Set(sel) : new Set() }
      return
    }
    // Place a note (or a whole chord) where you click.
    const beat = Math.floor(p.beat / grid + 1e-6) * grid
    const n = scale !== 'off' ? pn.snapToScale(p.n, root, scale) : p.n
    const notes = pn.chordNotes(n, chord, root, songScale).filter((x) => x >= LOW && x <= HIGH)
    const added: Hit[] = notes.map((x) => ({ id: uid(), pad, beat, pitch: x, length: lastLen.current }))
    const key = `piano-add-${Date.now()}`
    apply(added, [], key)
    setSel(new Set(added.map((h) => h.id)))
    drag.current = { kind: 'move', x0: p.beat, n0: p.n, base: added, key, lastN: 0 }
    if (bank) {
      const stops = notes.map((x) => playNote(bank, pad, x))
      setTimeout(() => stops.forEach((f) => f()), Math.max(150, Math.min(1200, (lastLen.current * 60000) / project.bpm)))
    }
  }

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const p = at(e)
    if (d.kind === 'erase') {
      const hid = ((document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('[data-note]') as HTMLElement | null)?.dataset.note
      if (hid) apply([], [hid], d.key)
      return
    }
    if (d.kind === 'box') {
      d.x1 = p.x
      d.y1 = p.y
      const x = Math.min(d.x0, d.x1)
      const y = Math.min(d.y0, d.y1)
      const w = Math.abs(d.x1 - d.x0)
      const h = Math.abs(d.y1 - d.y0)
      setBox({ x, y, w, h })
      const inside = hits.filter((n) => {
        const nx = n.beat * ppb
        const nw = (n.length ?? grid) * ppb
        const ny = (HIGH - (n.pitch ?? 0)) * ROW
        return nx + nw > x && nx < x + w && ny + ROW > y && ny < y + h
      })
      setSel(new Set([...d.add, ...inside.map((n) => n.id)]))
      return
    }
    const dBeat = Math.round((p.beat - d.x0) / grid) * grid
    if (d.kind === 'size') {
      apply(d.base.map((h) => ({ ...h, length: Math.max(grid, (h.length ?? grid) + dBeat) })), [], d.key)
      return
    }
    const dN = p.n - d.n0
    apply(d.base.map((h) => ({ ...h, beat: Math.max(0, h.beat + dBeat), pitch: scaleOn ? pn.snapToScale((h.pitch ?? 0) + dN, root, scale) : (h.pitch ?? 0) + dN })), [], d.key)
    if (dN !== d.lastN) {
      d.lastN = dN
      audition((d.base[0].pitch ?? 0) + dN, 0.4)
    }
  }

  const onUp = () => {
    const d = drag.current
    drag.current = null
    setBox(null)
    if (!d) return
    if (d.kind === 'move' || d.kind === 'size') {
      const first = useStore.getState().project.patterns.find((x) => x.id === id)?.hits.find((h) => h.id === d.base[0]?.id)
      if (first?.length) lastLen.current = first.length
    }
    useStore.getState().endGesture()
  }

  wheel.current = (e: WheelEvent) => {
    if (e.ctrlKey) {
      e.preventDefault()
      const el = scroller.current!
      const r = el.getBoundingClientRect()
      const x = e.clientX - r.left - 64 + el.scrollLeft
      const next = Math.max(16, Math.min(240, ppb * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))
      setPpb(next)
      requestAnimationFrame(() => (el.scrollLeft = (x * next) / ppb - (e.clientX - r.left - 64)))
      return
    }
    if (!e.altKey) return
    const hid = ((e.target as HTMLElement).closest('[data-note]') as HTMLElement | null)?.dataset.note
    if (!hid) return
    e.preventDefault()
    const group = sel.has(hid) ? hits.filter((h) => sel.has(h.id)) : hits.filter((h) => h.id === hid)
    const by = e.deltaY < 0 ? 1 : -1
    apply(group.map((h) => ({ ...h, gain: Math.max(-24, Math.min(6, (h.gain ?? 0) + by)) })), [], 'piano-gain')
  }

  const tool = (fn: (hs: Hit[]) => Hit[], replace = false) => {
    const t = target()
    if (!t.length) return
    const out = fn(t)
    apply(out, replace ? t.map((h) => h.id) : [])
    if (replace) setSel(new Set(out.map((h) => h.id)))
  }

  const keyDown = (n: number) => {
    if (!bank) return
    const notes = pn.chordNotes(n, chord, root, songScale)
    const stops = notes.map((x) => playNote(bank, pad, x))
    setHeld(new Set(notes))
    const end = () => {
      stops.forEach((f) => f())
      setHeld(new Set())
      window.removeEventListener('pointerup', end)
    }
    window.addEventListener('pointerup', end)
  }

  /** Idea: a melody over the selection's range (or the whole take); pressing it again swaps in another one. */
  const makeIdea = () => {
    const prev = new Set(idea.current.ids)
    const rest = hits.filter((h) => !prev.has(h.id))
    const picked = rest.filter((h) => sel.has(h.id))
    const from = picked.length ? Math.min(...picked.map((h) => h.beat)) : 0
    const to = picked.length ? Math.max(...picked.map((h) => h.beat + (h.length ?? grid))) : length
    idea.current.seed += 1
    const notes = pn.melodyIdea(pad, root, songScale, from, to, grid, rest, idea.current.seed * 7919)
    idea.current.ids = notes.map((h) => h.id)
    apply(notes, [...prev])
  }

  /** Draw volumes in the lane: notes under the pointer get the volume of its height. */
  const laneDraw = (e: React.PointerEvent) => {
    if (e.buttons !== 1 && e.type !== 'pointerdown') return
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const x = e.clientX - r.left + (scroller.current?.scrollLeft ?? 0) - 64
    const gain = Math.round(-24 + 30 * Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height)))
    const near = hits.filter((h) => Math.abs(h.beat * ppb - x) <= Math.max(4, ppb * grid * 0.5) && (!sel.size || sel.has(h.id)))
    if (near.length) apply(near.map((h) => ({ ...h, gain: gain || undefined })), [], 'piano-lane')
  }

  const addProgression = (i: number) => {
    const prog = pn.PROGRESSIONS[i]
    if (!prog) return
    const seventh = chord === 'scale7' || chord.endsWith('7')
    const start = sel.size ? Math.min(...hits.filter((h) => sel.has(h.id)).map((h) => h.beat)) : 0
    const added = pn.progressionHits(pad, prog.degrees, root, songScale, start, BPB, seventh)
    apply(added)
    setSel(new Set(added.map((h) => h.id)))
    if (scale === 'off') setPiano({ scale: songScale })
  }

  /**
   * Ghosts: the notes of the other piano takes of this bank, at their real pitch (both takes' pad notes
   * count), repeated across the view when they are shorter. Only for looking: they can't be clicked.
   */
  const ghostNotes: { key: string; beat: number; n: number; len: number; color: string }[] = []
  if (ghosts) {
    const view = width / ppb
    for (const o of project.patterns) {
      if (o.id === take.id || o.bank !== bank || !o.piano || o.length <= 0 || !o.hits.length) continue
      const shift = o.piano.pad === pad ? 0 : (o.piano.tune ?? detected.get(`${o.id}:${o.piano.pad}`) ?? 0) - tune
      const c = PAD_COLORS[o.piano.pad % PAD_COLORS.length]
      for (let k = 0; k * o.length < view && ghostNotes.length < 2000; k++)
        for (const h of o.hits) {
          const n = (h.pitch ?? 0) + shift
          const beat = k * o.length + h.beat
          if (h.mute || n < LOW || n > HIGH || beat >= view) continue
          ghostNotes.push({ key: `${o.id}:${k}:${h.id}`, beat, n, len: h.length ?? grid, color: c })
        }
    }
  }

  const beatBg = `repeating-linear-gradient(90deg, var(--grid-bar, #0003) 0 1px, transparent 1px ${ppb * BPB}px), repeating-linear-gradient(90deg, var(--grid-beat, #0001) 0 1px, transparent 1px ${ppb}px), repeating-linear-gradient(90deg, #00000008 0 1px, transparent 1px ${Math.max(4, ppb * grid)}px)`

  return (
    <div
      className="piano-roll"
      ref={root0}
      onContextMenu={(e) => e.preventDefault()}
      // A list you picked from lets go of the keyboard, so keys play notes again right away.
      onChange={(e) => (e.target as HTMLElement).tagName === 'SELECT' && (e.target as HTMLElement).blur()}
    >
      <WinTools win="piano" slot="title">
        <span>{take.name}</span>
      </WinTools>
      <WinTools win="piano">
        <button
          className={`btn icon ${rec ? 'on' : ''}`}
          onClick={() => {
            setRec(!rec)
            if (!rec && !running) void togglePatternPlay(0, true, take.id)
          }}
          aria-pressed={rec}
          aria-label="Record from the keyboard"
          title="Record: while the take plays, keys you press are written in"
        >
          <span className="pr-rec" aria-hidden />
        </button>
        <button
          className="btn icon"
          onClick={() => (running ? stopPlaylist() : togglePatternPlay(0, true, take.id))}
          aria-label={running ? 'Stop' : 'Play'}
          title={running ? 'Stop' : 'Play this take on a loop'}
        >
          {running ? <StopIcon /> : <PlayIcon />}
        </button>
      </WinTools>

      <div className="pr-bar">
        <label className="pr-field" title="Which sound the piano plays">
          <span className="pr-dot" style={{ background: color }} />
          <select className="select" value={pad} onChange={(e) => setPiano({ pad: Number(e.target.value) })} aria-label="Sound">
            {pads.map(({ i, r }) => (
              <option key={i} value={i}>
                {r!.cut.name ?? `Pad ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
        <select
          className="select"
          value={tuneSet ?? 'auto'}
          onChange={(e) => {
            if (e.target.value !== 'auto') return setPiano({ tune: Number(e.target.value) })
            detected.delete(tuneKey)
            edit((p) => {
              if (!p.piano) return
              if (p.piano.root !== undefined) p.piano.root = pc(p.piano.root + tune)
              delete p.piano.tune
            })
          }}
          aria-label="Note of the sound"
          title="The note this sound plays, found by listening to it. Pick another if the note names look wrong; Auto listens again"
        >
          <option value="auto">{tuneSet === undefined && detected.get(tuneKey) === null ? 'Note ?' : 'Auto'}</option>
          {TUNES.map((t) => (
            <option key={t} value={t}>
              {pn.noteName(0, t)}
            </option>
          ))}
        </select>
        <select className="select" value={chord} onChange={(e) => setChord(e.target.value)} aria-label="Chord" title="What one click or key places: a note or a whole chord. “Of the scale” picks the chord that fits the scale for each key.">
          {Object.entries(pn.CHORDS).map(([k, c]) => (
            <option key={k} value={k}>
              {c.name}
            </option>
          ))}
        </select>
        <span className="pr-group" title="Scale: its notes are lit, and new notes land on them">
          <select className="select" value={pc(root + tune)} onChange={(e) => setPiano({ root: pc(Number(e.target.value) - tune) })} aria-label="Scale root" disabled={!scaleOn}>
            {pn.NOTE_NAMES.map((n, i) => (
              <option key={n} value={i}>
                {n}
              </option>
            ))}
          </select>
          <select className="select" value={scale} onChange={(e) => setPiano({ scale: e.target.value })} aria-label="Scale">
            {Object.entries(pn.SCALES).map(([k, s]) => (
              <option key={k} value={k}>
                {s.name}
              </option>
            ))}
          </select>
        </span>
        <select className="select" value="" onChange={(e) => addProgression(Number(e.target.value))} aria-label="Add chord progression" title="Add a chord progression, one chord per bar, in the scale">
          <option value="" disabled>
            Progression
          </option>
          {pn.PROGRESSIONS.map((p, i) => (
            <option key={p.name} value={i}>
              {p.name}
            </option>
          ))}
        </select>
        <span className="pr-sep" />
        <select className="select" value={grid} onChange={(e) => setGrid(Number(e.target.value))} aria-label="Grid" title="Grid: where notes snap to">
          {GRIDS.map((g) => (
            <option key={g.name} value={g.v}>
              {g.name}
            </option>
          ))}
        </select>
        <select className="select" value={length / BPB} onChange={(e) => {
            const len = Number(e.target.value) * BPB
            edit((p) => {
              p.length = len
              // Notes past the new end go; notes that run over it are shortened.
              p.hits = p.hits.filter((h) => h.beat < len - 1e-6)
              for (const h of p.hits) if (h.length !== undefined && h.beat + h.length > len) h.length = len - h.beat
            })
          }} aria-label="Length in bars" title="How many bars the take has">
          {[...new Set([1, 2, 4, 8, 16, length / BPB])].sort((a, b) => a - b).map((b) => (
            <option key={b} value={b}>
              {b} {b === 1 ? 'bar' : 'bars'}
            </option>
          ))}
        </select>
        <span className="pr-sep" />
        <select
          className="select"
          value=""
          onChange={(e) => tool((hs) => pn.arpeggiate(hs, grid, e.target.value as 'up' | 'down' | 'updown'), true)}
          aria-label="Arpeggio"
          title="Arpeggio: play the selected chords one note at a time, at the grid speed"
        >
          <option value="" disabled>
            Arp
          </option>
          <option value="up">Up</option>
          <option value="down">Down</option>
          <option value="updown">Up and down</option>
        </select>
        <button className="btn small" onClick={() => tool((hs) => pn.strum(hs, Math.min(grid, 0.25) / 3))} title="Strum: the notes of each chord start one after another, like a guitar">
          Strum
        </button>
        <button className="btn small" onClick={() => tool((hs) => pn.quantize(hs, grid))} title="Quantize: move the notes onto the grid">
          Quantize
        </button>
        <button className="btn small" onClick={() => tool((hs) => pn.legato(hs, length))} title="Legato: every note lasts until the next one">
          Legato
        </button>
        <button className="btn small" onClick={() => tool((hs) => pn.humanize(hs))} title="Humanize: small random changes in timing and volume, like a person playing">
          Humanize
        </button>
        <select
          className="select"
          value={rhythm}
          onChange={(e) => {
            const r = pn.RHYTHMS.find((x) => x.name === e.target.value)
            if (r) tool((hs) => pn.rhythmize(hs, r), true)
            setRhythm('')
          }}
          aria-label="Chord rhythm"
          title="Rhythm: play the selected chords in a rhythm instead of holding them"
        >
          <option value="" disabled>
            Rhythm
          </option>
          {pn.RHYTHMS.filter((r) => r.cell).map((r) => (
            <option key={r.name} value={r.name}>
              {r.name}
            </option>
          ))}
        </select>
        <button className="btn small" onClick={() => tool((hs) => pn.invert(hs, true))} aria-label="Inversion up" title="Inversion up: the lowest note of each chord moves up an octave">
          Inv ↑
        </button>
        <button className="btn small" onClick={() => tool((hs) => pn.invert(hs, false))} aria-label="Inversion down" title="Inversion down: the highest note of each chord moves down an octave">
          Inv ↓
        </button>
        <button className="btn small" onClick={() => tool((hs) => pn.fitToScale(hs, root, scale))} disabled={!scaleOn} title="Fit to scale: move notes that don't fit onto the nearest note of the scale">
          Fit scale
        </button>
        <button className="btn small" onClick={makeIdea} title="Idea: a melody that fits the scale and your chords. Click again for another one; Ctrl+Z to undo">
          Idea
        </button>
        <button className="btn small" onClick={() => tool((hs) => pn.transpose(hs, -12))} aria-label="Octave down" title="Selected notes one octave down (arrow keys: one note, Shift: octave)">
          −8va
        </button>
        <button className="btn small" onClick={() => tool((hs) => pn.transpose(hs, 12))} aria-label="Octave up" title="Selected notes one octave up">
          +8va
        </button>
        <span className="pr-sep" />
        <button className="btn small" onClick={() => tool((hs) => pn.chop(hs, grid), true)} title="Chop: cut the selected notes into grid-long pieces">
          Chop
        </button>
        <button className="btn small" onClick={() => tool((hs) => pn.glue(hs, grid), true)} title="Glue: join notes of the same pitch that touch into one long note">
          Glue
        </button>
        <button className="btn small" onClick={() => tool((hs) => pn.toggleMute(hs))} title="Mute: the selected notes stay but don't play (Shift+M). Again to unmute">
          Mute
        </button>
        <select
          className="select"
          value=""
          onChange={(e) => tool((hs) => pn.setChance(hs, Number(e.target.value)))}
          aria-label="Chance"
          title="Chance: how often the selected notes play. Below 100 % they play some rounds and skip others, so a loop doesn't sound the same every time"
        >
          <option value="" disabled>
            Chance
          </option>
          {CHANCES.map((c) => (
            <option key={c} value={c}>
              {Math.round(c * 100)} %
            </option>
          ))}
        </select>
        <button
          className={`btn small ${ghosts ? 'on' : ''}`}
          onClick={() => setGhosts(!ghosts)}
          aria-pressed={ghosts}
          title="Ghosts: show the notes of the other piano takes of this song faded behind, to play along with them"
        >
          Ghosts
        </button>
      </div>

      <div className="pr-scroll" ref={scroller} onScroll={(e) => laneInner.current && (laneInner.current.style.transform = `translateX(${-e.currentTarget.scrollLeft}px)`)}>
        <div className="pr-inner" style={{ width: width + 64, height: rows * ROW }}>
          <div className="pr-keys" title="Click to hear · computer keys Z–M and Q–P play · the two keys right of 0 change the octave">
            {Array.from({ length: rows }, (_, k) => {
              const n = HIGH - k
              const black = pn.isBlack(n)
              const out = scaleOn && !pn.inScale(n, root, scale)
              return (
                <div
                  key={n}
                  className={`pr-key ${black ? 'black' : ''} ${held.has(n) ? 'down' : ''} ${out ? 'out' : ''} ${n === 0 ? 'own' : ''} ${n >= octave && n <= octave + 28 ? 'kb' : ''}`}
                  style={{ height: ROW }}
                  onPointerDown={(e) => {
                    e.preventDefault()
                    keyDown(n)
                  }}
                >
                  {pc(n + tune) === 0 && <span>{pn.noteName(n, tune)}</span>}
                </div>
              )
            })}
          </div>
          <div
            className="pr-grid"
            ref={gridEl}
            style={{ width, height: rows * ROW, backgroundImage: beatBg }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          >
            {Array.from({ length: rows }, (_, k) => {
              const n = HIGH - k
              const out = scaleOn && !pn.inScale(n, root, scale)
              const isRoot = scaleOn && (((n - root) % 12) + 12) % 12 === 0
              return <div key={n} className={`pr-row ${pn.isBlack(n) ? 'black' : ''} ${out ? 'out' : ''} ${isRoot ? 'root' : ''}`} style={{ top: k * ROW, height: ROW }} />
            })}
            <div className="pr-end" style={{ left: length * ppb }} />
            {ghosts &&
              ghostNotes.map((g) => (
                <div key={g.key} className="pr-ghost" style={{ left: g.beat * ppb, top: (HIGH - g.n) * ROW, width: Math.max(3, g.len * ppb - 1), height: ROW - 1, '--c': g.color } as React.CSSProperties} />
              ))}
            {hits.map((h) => {
              const n = h.pitch ?? 0
              if (n < LOW || n > HIGH) return null
              const g = h.gain ?? 0
              const maybe = h.chance !== undefined && h.chance < 1
              return (
                <div
                  key={h.id}
                  data-note={h.id}
                  className={`pr-note ${sel.has(h.id) ? 'sel' : ''} ${h.mute ? 'muted' : ''} ${maybe ? 'maybe' : ''}`}
                  style={{ left: h.beat * ppb, top: (HIGH - n) * ROW, width: Math.max(4, (h.length ?? grid) * ppb - 1), height: ROW - 1, '--c': color, '--gap': `${Math.round((1 - (h.chance ?? 1)) * 8)}px`, opacity: Math.max(0.35, Math.min(1, 1 + g / 24)) } as React.CSSProperties}
                  title={`${pn.noteName(n, tune)}${g ? ` · ${g > 0 ? '+' : ''}${g.toFixed(0)} dB` : ''}${maybe ? ` · ${Math.round(h.chance! * 100)} % chance` : ''}${h.mute ? ' · muted' : ''} · drag to move · right edge: length · right-click: delete · Alt + wheel: volume`}
                >
                  {(h.length ?? grid) * ppb > 26 && <span>{pn.noteName(n, tune)}</span>}
                </div>
              )
            })}
            {box && <div className="pr-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
            <div className="pr-head" ref={headEl} />
          </div>
        </div>
      </div>
      <div className="pr-lane" title="Volume of each note: click or drag up and down" onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); laneDraw(e) }} onPointerMove={laneDraw} onPointerUp={() => useStore.getState().endGesture()}>
        <div className="pr-lane-inner" ref={laneInner} style={{ width: width + 64 }}>
          {hits.map((h) => (
            <i key={h.id} className={sel.has(h.id) ? 'sel' : ''} style={{ left: 64 + h.beat * ppb, height: `${((h.gain ?? 0) + 24) / 30 * 100}%`, '--c': color } as React.CSSProperties} />
          ))}
        </div>
      </div>
    </div>
  )
}
