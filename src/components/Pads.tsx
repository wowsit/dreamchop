import { sourceAudio } from '../audio/joined'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DrumAdd, DrumDesigner } from './DrumDesigner'
import { setDrum } from '../project/drums'
import { copyPad } from '../project/pads'
import { SOUND_MIME, soundToPad } from '../project/sampleKit'
import { recordPress, recordRelease } from '../audio/recorder'
import { DREAM_CANVAS, KIT_ID, NUMPAD_ORDER, PAD_COLORS, currentSong, padCount, padKeyLabel, usePadChops, useMedia, useSong, useStore, type Cut } from '../store'
import { hit, onHit, padKey, release } from '../audio/engine'
import { bankPads, padSound, resolvePad } from '../project/sound'
import { download, wavBlob } from '../audio/render'
import { renderForExport } from '../audio/renderSound'
import { SoundEditor, patchAt, resetSound } from './SoundEditor'
import { WinTools } from './Deck'
import { peakBetween, peaksOf } from '../audio/peaks'
import './Pads.css'

/** A pad with a sound plays it. In pick mode an empty pad opens the song view to choose its part. */
export function pressPad(i: number) {
  const st = useStore.getState()
  if (i >= padCount(st.options.layout)) return
  if (st.kitOpen) {
    if (!st.project.kit.pads[i] || !resolvePad(st.project, KIT_ID, i)) return st.set({ kitPick: i, selectedPad: i })
    hit(KIT_ID, i)
    recordPress(KIT_ID, i)
    return st.set({ selectedPad: i })
  }
  const song = currentSong(st)
  if (!song) return
  if (!song.pads[i]) {
    if (song.drums) return st.set({ selectedPad: i, editing: null })
    if (st.options.chopStyle === 'pick') st.set({ picking: i, selectedPad: i })
    return
  }
  hit(song.id, i)
  recordPress(song.id, i)
  st.set({ selectedPad: i, editing: { level: 'cut', pad: i } })
}
export function releasePad(i: number) {
  const st = useStore.getState()
  // Recording with "hold for length": letting go stops the sound, so you hear what gets recorded.
  const force = st.recording && st.options.recHold
  if (st.kitOpen) {
    release(KIT_ID, i, force)
    return recordRelease(KIT_ID, i)
  }
  const song = currentSong(st)
  if (!song) return
  release(song.id, i, force)
  recordRelease(song.id, i)
}

export function Pads() {
  const songChops = usePadChops()
  const song = useSong()
  const kitOpen = useStore((s) => s.kitOpen)
  const project = useStore((s) => s.project)
  const bank = kitOpen ? KIT_ID : song?.id
  const kitPads = useMemo(() => (kitOpen ? bankPads(project, KIT_ID) : []), [kitOpen, project])
  const chops = kitOpen ? kitPads.map((x) => x?.cut ?? null) : songChops
  const selected = useStore((s) => s.selectedPad)
  const layout = useStore((s) => s.options.layout)
  const pickMode = useStore((s) => s.options.chopStyle === 'pick')
  const media = useStore((s) => s.media)
  const order = layout === 'numpad' ? NUMPAD_ORDER : Array.from({ length: padCount(layout) }, (_, i) => i)
  const [flash, setFlash] = useState<Record<string, boolean>>({})

  useEffect(
    () =>
      onHit((key) => {
        setFlash((f) => ({ ...f, [key]: true }))
        setTimeout(() => setFlash((f) => ({ ...f, [key]: false })), 110)
      }),
    [],
  )
  if (!bank) return null
  const pick = pickMode || kitOpen || !!song?.drums

  return (
    <>
      <WinTools win="pads" slot="tools">
        <span className="pads-song" title={kitOpen ? 'Kit' : song?.name}>
          {kitOpen ? 'Kit' : song?.name}
        </span>
      </WinTools>
      <div className={`pads ${layout}`}>
        {order.map((i) => {
          const cut = chops[i]
          const has = !!cut
          const key = padKeyLabel(layout, i)
          const lit = !!flash[padKey(bank, i)]
          const buffer = has ? media[kitOpen ? kitPads[i]?.song.id ?? '' : bank]?.buffer : undefined
          return (
            // A div, not a <button>: Firefox never starts a drag on a button.
            <div
              key={i}
              role="button"
              tabIndex={!has && !pick ? -1 : 0}
              aria-disabled={!has && !pick}
              aria-label={has ? `Pad ${i + 1}${cut.name ? `, ${cut.name}` : ''}, ${(cut.end - cut.start).toFixed(2)} seconds` : `Pad ${i + 1}, empty`}
              aria-keyshortcuts={key}
              className={`pad ${has ? '' : 'empty'} ${!has && !pick ? 'off' : ''} ${lit ? 'hit' : ''} ${selected === i ? 'sel' : ''}`}
              style={{ '--c': PAD_COLORS[i] } as React.CSSProperties}
              draggable={has}
              data-pad={i}
              onDragOver={(e) => {
                // A drum sound from a kit's sound list: onto any pad (replaces what's there).
                if (e.dataTransfer.types.includes(SOUND_MIME)) {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'copy'
                  e.currentTarget.classList.add('drop')
                  return
                }
                // Drop a pad on an empty pad: a copy.
                if (has || !e.dataTransfer.types.includes('application/x-dreamchop-pad')) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
                e.currentTarget.classList.add('drop')
              }}
              onDragLeave={(e) => e.currentTarget.classList.remove('drop')}
              onDrop={(e) => {
                e.currentTarget.classList.remove('drop')
                const snd = e.dataTransfer.getData(SOUND_MIME)
                if (snd) {
                  e.preventDefault()
                  const d = JSON.parse(snd) as { kitId: string; index: number }
                  if (soundToPad(d.kitId, d.index, bank, i)) hit(bank, i)
                  return
                }
                if (has) return
                try {
                  const d = JSON.parse(e.dataTransfer.getData('application/x-dreamchop-pad')) as { songId: string; pad: number }
                  if (d.songId === bank) copyPad(bank, d.pad, i)
                } catch {
                  /* not a pad */
                }
              }}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && (has || pick)) {
                  e.preventDefault()
                  e.stopPropagation()
                  pressPad(i)
                }
              }}
              onKeyUp={(e) => (e.key === 'Enter' || e.key === ' ') && releasePad(i)}
              onDragStart={(e) => {
                // Drag a pad onto the playlist to place it.
                e.dataTransfer.setData('application/x-dreamchop-pad', JSON.stringify({ songId: bank, pad: i }))
                e.dataTransfer.effectAllowed = 'copy'
              }}
              onPointerDown={(e) => e.button === 0 && (has || pick) && pressPad(i)}
              onPointerUp={() => releasePad(i)}
              title={
                (kitOpen && kitPads[i] ? `${cut?.name ?? `Pad ${(project.kit.pads[i]?.pad ?? 0) + 1}`} · from ${kitPads[i]!.song.name}` : (cut?.name ?? (has ? `Pad ${i + 1}` : ''))) +
                (key && key !== String(i + 1) ? `${has || pick ? ' · ' : ''}key ${key}` : '')
              }
            >
              <span className="pad-top">
                <span className="pad-n">{i + 1}</span>
                {key && key !== String(i + 1) && <span className="pad-k">{key}</span>}
                {has && <i className={`pad-led ${lit ? 'on' : ''}`} aria-hidden />}
              </span>
              {has ? <PadWave buffer={buffer} cut={cut} /> : <span className="pad-gap" />}
              <span className="pad-foot">
                {has && <span className="pad-len">{(cut.end - cut.start).toFixed(2)}</span>}
                {cut?.name && <span className="pad-name">{cut.name}</span>}
                {kitOpen && kitPads[i] && (
                  <span className="pad-from" style={{ '--sc': kitPads[i]!.song.color } as React.CSSProperties}>
                    {project.kit.pads[i]?.linked ? '' : '◇ '}
                    {kitPads[i]!.song.name.split(' - ')[0]}
                  </span>
                )}
                {!has && pick && <span className="pad-plus">+</span>}
              </span>
            </div>
          )
        })}
      </div>
    </>
  )
}

/** Peaks of a stretch of sound, one per column (largest first column … last), and the loudest. */
function columns(buffer: AudioBuffer, t0: number, t1: number, n: number): { cols: Float32Array; max: number } {
  const pk = peaksOf(buffer)
  const sr = buffer.sampleRate
  const cols = new Float32Array(n)
  const step = (t1 - t0) / n
  let max = 0
  for (let x = 0; x < n; x++) {
    const m = peakBetween(pk, sr, t0 + x * step, t0 + (x + 1) * step)
    cols[x] = m
    if (m > max) max = m
  }
  return { cols, max }
}

/** Fill a mirrored waveform shape between columns a and b (canvas pixels, `px` per column). */
function fillWave(g: CanvasRenderingContext2D, cols: Float32Array, a: number, b: number, px: number, mid: number, half: number, scale: number) {
  if (b <= a) return
  g.beginPath()
  g.moveTo(a * px, mid)
  for (let x = a; x < b; x++) g.lineTo((x + 0.5) * px, mid - Math.max(0.6, cols[x] * scale * half))
  g.lineTo(b * px, mid)
  for (let x = b - 1; x >= a; x--) g.lineTo((x + 0.5) * px, mid + Math.max(0.6, cols[x] * scale * half))
  g.closePath()
  g.fill()
}

/** Redraw a canvas at its on-screen size (and again when that changes). */
function useCanvas(draw: (g: CanvasRenderingContext2D, w: number, h: number, dpr: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null)
  const fn = useRef(draw)
  fn.current = draw
  useLayoutEffect(() => {
    const c = ref.current
    if (!c) return
    const paint = () => {
      const dpr = window.devicePixelRatio || 1
      const w = c.clientWidth
      const h = c.clientHeight
      if (!w || !h) return
      const W = Math.round(w * dpr)
      const H = Math.round(h * dpr)
      if (c.width !== W) c.width = W
      if (c.height !== H) c.height = H
      const g = c.getContext('2d')!
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      fn.current(g, w, h, dpr)
    }
    paint()
    const ro = new ResizeObserver(paint)
    ro.observe(c)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return ref
}

/** A pad's cut as a filled, mirrored ink waveform. */
function PadWave({ buffer, cut }: { buffer?: AudioBuffer; cut: Cut }) {
  const ref = useCanvas(
    (g, w, h) => {
      if (!buffer || cut.end <= cut.start) return
      const px = 2
      const n = Math.max(1, Math.floor(w / px))
      const { cols, max } = columns(sourceAudio(buffer, cut), cut.start, cut.end, n)
      g.fillStyle = DREAM_CANVAS.wave
      fillWave(g, cols, 0, n, w / n, h / 2, h / 2, max > 0 ? 1 / max : 0)
    },
    [buffer, cut.start, cut.end, cut.joined],
  )
  return <canvas ref={ref} className="pad-wave" aria-hidden />
}

/** Song time shown around a cut: the cut plus some of the song on both sides. */
function viewAround(start: number, end: number, duration: number): [number, number] {
  const len = Math.max(0.05, end - start)
  const ctx = Math.max(len * 0.6, 0.75)
  let a = start - ctx
  let b = end + ctx
  if (a < 0) [a, b] = [0, Math.min(duration, b - a)]
  if (b > duration) [a, b] = [Math.max(0, a - (b - duration)), duration]
  return [a, b]
}

const RULER = 16
const niceStep = (span: number, n: number) => {
  const raw = span / n
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p
  return 10 * p
}

/**
 * The song around a pad's part: the part in the pad's color with handles on both ends, a time
 * ruler on top. Drag a handle (or focus it and use the arrow keys) to move that end, when the pad
 * was picked by hand.
 */
function PartWave({ songId, pad, cut, buffer, duration, editable }: { songId: string; pad: number; cut: Cut; buffer: AudioBuffer; duration: number; editable: boolean }) {
  const [frozen, setFrozen] = useState<[number, number] | null>(null)
  const [a, b] = frozen ?? viewAround(cut.start, cut.end, duration)
  const box = useRef<HTMLDivElement>(null)
  const color = PAD_COLORS[pad]
  const ref = useCanvas(
    (g, w, h) => {
      const top = RULER
      const H = h - top
      const px = 2
      const n = Math.max(1, Math.floor(w / px))
      const cw = w / n
      const { cols, max } = columns(buffer, a, b, n)
      const scale = max > 0 ? 0.92 / max : 0
      const xOf = (t: number) => ((t - a) / (b - a)) * w
      const x0 = xOf(cut.start)
      const x1 = xOf(cut.end)
      // The part.
      g.fillStyle = color
      g.fillRect(x0, top, x1 - x0, H)
      // Ruler: ticks and seconds.
      const step = niceStep(b - a, Math.max(2, Math.floor(w / 70)))
      const digits = step < 0.1 ? 2 : step < 1 ? 1 : 0
      g.fillStyle = DREAM_CANVAS.bar
      g.fillRect(0, top - 1, w, 1)
      g.font = `600 10px ${getComputedStyle(document.documentElement).getPropertyValue('--font') || 'sans-serif'}`
      g.textBaseline = 'middle'
      for (let t = Math.ceil(a / step) * step; t <= b + 1e-9; t += step) {
        const x = Math.round(xOf(t)) + 0.5
        g.fillStyle = DREAM_CANVAS.bar
        g.fillRect(x - 0.5, top - 6, 1, 6)
        g.fillStyle = DREAM_CANVAS.ink
        g.fillText(t.toFixed(digits), x + 3, (top - 2) / 2 + 1)
      }
      // The waveform: quiet outside the part, ink inside it.
      const mid = top + H / 2
      const half = H / 2 - 2
      const c0 = Math.max(0, Math.min(n, Math.round(x0 / cw)))
      const c1 = Math.max(0, Math.min(n, Math.round(x1 / cw)))
      g.fillStyle = DREAM_CANVAS.waveQuiet
      fillWave(g, cols, 0, c0, cw, mid, half, scale)
      fillWave(g, cols, c1, n, cw, mid, half, scale)
      g.fillStyle = DREAM_CANVAS.wave
      fillWave(g, cols, c0, c1, cw, mid, half, scale)
      // Its edges.
      g.fillStyle = DREAM_CANVAS.ink
      g.fillRect(x0, top, x1 - x0, 2)
      g.fillRect(x0, h - 2, x1 - x0, 2)
    },
    [buffer, a, b, cut.start, cut.end, color],
  )

  const MIN = 0.02
  function setEdge(edge: 'start' | 'end', t: number, key: string) {
    useStore.getState().update((p) => {
      const c = p.songs.find((s) => s.id === songId)?.pads[pad]
      if (!c) return
      if (edge === 'start') c.start = Math.max(0, Math.min(c.end - MIN, t))
      else c.end = Math.min(duration, Math.max(c.start + MIN, t))
    }, key)
  }
  function grab(edge: 'start' | 'end', e: React.PointerEvent) {
    if (!editable || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const el = box.current
    if (!el) return
    const view: [number, number] = [a, b]
    setFrozen(view)
    const r = el.getBoundingClientRect()
    const key = `part-${songId}-${pad}-${edge}-${Date.now()}`
    const move = (ev: PointerEvent) => setEdge(edge, view[0] + ((ev.clientX - r.left) / r.width) * (view[1] - view[0]), key)
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      useStore.getState().endGesture()
      setFrozen(null)
      hit(songId, pad)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const pct = (t: number) => `${((t - a) / (b - a)) * 100}%`
  const handle = (edge: 'start' | 'end') => {
    const t = edge === 'start' ? cut.start : cut.end
    return (
      <span
        className={`part-handle ${edge} ${editable ? '' : 'fixed'}`}
        style={{ left: pct(t) }}
        role={editable ? 'slider' : undefined}
        tabIndex={editable ? 0 : undefined}
        aria-label={edge === 'start' ? 'Start of the part' : 'End of the part'}
        aria-valuemin={editable ? 0 : undefined}
        aria-valuemax={editable ? Number(duration.toFixed(2)) : undefined}
        aria-valuenow={editable ? Number(t.toFixed(2)) : undefined}
        aria-valuetext={editable ? `${t.toFixed(2)} s` : undefined}
        title={editable ? `${edge === 'start' ? 'Start' : 'End'}: ${t.toFixed(2)} s. Drag to move it (arrow keys, Shift for fine).` : `${edge === 'start' ? 'Start' : 'End'}: ${t.toFixed(2)} s`}
        onPointerDown={(e) => grab(edge, e)}
        onKeyDown={(e) => {
          if (!editable || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
          e.preventDefault()
          e.stopPropagation()
          const d = (e.shiftKey ? 0.001 : 0.01) * (e.key === 'ArrowLeft' ? -1 : 1)
          setEdge(edge, t + d, `part-key-${songId}-${pad}-${edge}`)
        }}
        onKeyUp={() => editable && useStore.getState().endGesture()}
      >
        <i />
      </span>
    )
  }
  return (
    <div className="part-wave" ref={box}>
      <canvas
        ref={ref}
        aria-hidden
        title="Play this pad"
        onPointerDown={(e) => e.button === 0 && hit(songId, pad)}
        onPointerUp={() => release(songId, pad)}
      />
      {cut.start >= a && handle('start')}
      {cut.end <= b && handle('end')}
    </div>
  )
}

/** Right of the pads: the selected pad's sound (or the song's sound). */
export function PadInspector() {
  const i = useStore((s) => s.selectedPad)
  const editing = useStore((s) => s.editing)
  const song = useSong()
  const media = useMedia()
  const pick = useStore((s) => s.options.chopStyle === 'pick')
  const project = useStore((s) => s.project)
  const { update, set, setPad } = useStore.getState()
  const cut = i === null || !song ? null : song.pads[i]

  if (!song) return null
  if (editing?.level === 'song') {
    return (
      <div className="inspector">
        <SoundEditor level="song" />
      </div>
    )
  }
  if (i !== null && !cut && song.drums) {
    return (
      <div className="inspector">
        <DrumAdd songId={song.id} pad={i} />
      </div>
    )
  }
  if (i === null || !cut) {
    return (
      <div className="inspector empty-state">
        <button className="btn ghost" onClick={() => set({ editing: { level: 'song' } })} title="Change how every pad from this song sounds">
          Song sound
        </button>
      </div>
    )
  }

  const at = { level: 'cut' as const, pad: i }
  const hasPatch = Object.keys(patchAt(project, song.id, at) ?? {}).length > 0
  const len = cut.end - cut.start

  return (
    <div className="inspector padset">
      <WinTools win="padset" slot="title">
        <span className="swatch padset-swatch" style={{ background: PAD_COLORS[i] }} aria-hidden />
        <input
          className="name-input padset-name"
          value={cut.name ?? ''}
          placeholder={`Pad ${i + 1}`}
          aria-label="Pad name"
          title="Name this pad"
          size={Math.max(5, (cut.name ?? `Pad ${i + 1}`).length + 1)}
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) =>
            update((p) => {
              const c = p.songs.find((s) => s.id === song.id)?.pads[i]
              if (c) c.name = e.target.value || undefined
            }, `name-${song.id}-${i}`)
          }
        />
        <span className="padset-len">{len.toFixed(2)} s</span>
      </WinTools>
      <WinTools win="padset" slot="tools">
        <button className="btn ghost" disabled={!hasPatch} onClick={() => resetSound(song.id, at)} title="Clear every sound change made to this pad and go back to how it was.">
          Reset
        </button>
        {(pick || song.drums) && (
          <button
            className="btn danger"
            title="Empty this pad"
            onClick={() => {
              if (song.drums) setDrum(song.id, i, null)
              else setPad(i, null)
              set({ selectedPad: null, editing: null })
            }}
          >
            Clear pad
          </button>
        )}
        {pick && !song.drums && (
          <button className="btn" onClick={() => set({ picking: i })} title="Choose another part of the song for this pad">
            Change part
          </button>
        )}
        <button
          className="btn"
          title="Download this pad's sound as a WAV file"
          onClick={() =>
            media &&
            renderForExport(media.buffer, cut, padSound(song, i), song.bpm, useStore.getState().project.bpm).then((b) =>
              download(wavBlob(b), `${song.name} - ${cut.name ?? `pad ${i + 1}`}.wav`),
            )
          }
        >
          Save chop
        </button>
      </WinTools>

      {song.drums?.[i] && <DrumDesigner songId={song.id} pad={i} voice={song.drums[i]!} />}
      {media && !song.drums && <PartWave songId={song.id} pad={i} cut={cut} buffer={sourceAudio(media.buffer, cut)} duration={cut.joined?.length ?? (song.duration || media.buffer.duration)} editable={pick} />}
      <SoundEditor level="cut" pad={i} bare />
    </div>
  )
}
