import { useEffect, useRef, useState } from 'react'
import { DEFAULT_MASTER, useStore, type MasterFx } from '../store'
import { getMaster, peekMaster } from '../audio/engine'
import './Master.css'

type Knob = {
  key: Exclude<keyof MasterFx, 'volume'>
  label: string
  hint: string
  min: number
  max: number
  show: (v: number) => string
}

const KNOBS: Knob[] = [
  { key: 'room', label: 'Room', hint: 'Adds space, like playing in a big room', min: 0, max: 1, show: (v) => (v ? `${Math.round(v * 100)}%` : 'Off') },
  { key: 'tape', label: 'Tape', hint: 'Warm, slightly wobbly old-tape sound', min: 0, max: 1, show: (v) => (v ? `${Math.round(v * 100)}%` : 'Off') },
  {
    key: 'tone',
    label: 'Tone',
    hint: 'Turn left for a darker, softer sound, right for a brighter one',
    min: -1,
    max: 1,
    show: (v) => (Math.abs(v) < 0.01 ? 'As is' : v < 0 ? `Dark ${Math.round(-v * 100)}` : `Bright ${Math.round(v * 100)}`),
  },
  { key: 'glue', label: 'Glue', hint: 'Evens out loud and quiet parts so everything sounds like one mix', min: 0, max: 1, show: (v) => (v ? `${Math.round(v * 100)}%` : 'Off') },
  {
    key: 'width',
    label: 'Width',
    hint: 'Turn left to narrow the sound (mono), right to make it wider',
    min: 0,
    max: 2,
    show: (v) => (Math.abs(v - 1) < 0.01 ? 'As is' : v < 0.01 ? 'Mono' : `${Math.round(v * 100)}%`),
  },
]

const setMaster = (patch: Partial<MasterFx>, key?: string) =>
  useStore.getState().update((p) => {
    Object.assign(p.master, patch)
  }, key)

/** A round knob: drag up/down (Shift = fine), mouse wheel, arrow keys; double-click resets. */
function KnobControl({ k, value }: { k: Knob; value: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const span = k.max - k.min
  const frac = (value - k.min) / span
  const clamp = (v: number) => Math.min(k.max, Math.max(k.min, Math.round(v * 1000) / 1000))
  const def = DEFAULT_MASTER[k.key]

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const cur = useStore.getState().project.master[k.key]
      setMaster({ [k.key]: clamp(cur - Math.sign(e.deltaY) * span * 0.02) }, `master-${k.key}-wheel`)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    el.focus()
    const gesture = `master-${k.key}-${Date.now()}`
    const y0 = e.clientY
    const v0 = value
    const move = (ev: PointerEvent) => {
      const px = ev.shiftKey ? 600 : 150 // pixels for the full range
      setMaster({ [k.key]: clamp(v0 + ((y0 - ev.clientY) / px) * span) }, gesture)
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      useStore.getState().endGesture()
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  const key = (e: React.KeyboardEvent) => {
    const step = span * (e.shiftKey ? 0.01 : 0.05)
    let v: number | null = null
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') v = value + step
    if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') v = value - step
    if (e.key === 'Home') v = k.min
    if (e.key === 'End') v = k.max
    if (v === null) return
    e.preventDefault()
    e.stopPropagation()
    setMaster({ [k.key]: clamp(v) }, `master-${k.key}-key`)
  }

  // Arc from -135° to +135°; centered knobs (Tone, Width) fill from the middle.
  const R = 19
  const C = 24
  const ang = (f: number) => ((-135 + f * 270) * Math.PI) / 180
  const pt = (f: number, r = R) => [C + r * Math.sin(ang(f)), C - r * Math.cos(ang(f))]
  const arc = (f0: number, f1: number) => {
    const [x0, y0] = pt(f0)
    const [x1, y1] = pt(f1)
    return `M ${x0} ${y0} A ${R} ${R} 0 ${(f1 - f0) * 270 > 180 ? 1 : 0} 1 ${x1} ${y1}`
  }
  const from = (def - k.min) / span
  const [px, py] = pt(frac, R - 7)
  const active = Math.abs(value - def) > 0.005

  return (
    <div className={`knob ${active ? 'active' : ''}`} title={k.hint}>
      <div
        ref={ref}
        className="knob-dial"
        role="slider"
        tabIndex={0}
        aria-label={k.label}
        aria-valuemin={k.min}
        aria-valuemax={k.max}
        aria-valuenow={value}
        aria-valuetext={k.show(value)}
        onPointerDown={down}
        onKeyDown={key}
        onDoubleClick={() => setMaster({ [k.key]: def })}
      >
        <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden>
          <path d={arc(0, 1)} className="knob-track" />
          {active && <path d={arc(Math.min(from, frac), Math.max(from, frac))} className="knob-value" />}
          <circle cx={C} cy={C} r={R - 4} className="knob-cap" />
          <line x1={C} y1={C} x2={px} y2={py} className="knob-pointer" />
        </svg>
      </div>
      <span className="knob-label">{k.label}</span>
      <span className="knob-val mono">{k.show(value)}</span>
    </div>
  )
}

/** Live output level, with a warning light when it gets too loud. */
function Meter() {
  const bars = useRef<(HTMLDivElement | null)[]>([])
  const light = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let raf = 0
    let clipUntil = 0
    const toFrac = (db: number) => Math.max(0, Math.min(1, (db + 48) / 48))
    const tick = () => {
      const lv = peekMaster()?.level() ?? [-Infinity, -Infinity]
      lv.forEach((db, i) => {
        const el = bars.current[i]
        if (el) el.style.transform = `scaleY(${toFrac(db)})`
      })
      const now = performance.now()
      if (Math.max(...lv) > -1.5) clipUntil = now + 1200
      light.current?.classList.toggle('on', now < clipUntil)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <div className="meter" title="How loud it is right now. If the light turns red, turn the volume down a little.">
      <span className="meter-light" ref={light} />
      <div className="meter-bars">
        {[0, 1].map((i) => (
          <div key={i} className="meter-bar">
            <div className="meter-fill" ref={(el) => void (bars.current[i] = el)} />
          </div>
        ))}
      </div>
    </div>
  )
}

/** Master: volume, level meter and the effects on everything you hear and export. */
export function MasterPanel() {
  const master = useStore((s) => s.project.master)
  const [before, setBefore] = useState(false)
  const changed = (Object.keys(DEFAULT_MASTER) as (keyof MasterFx)[]).some((k) => k !== 'volume' && Math.abs(master[k] - DEFAULT_MASTER[k]) > 0.005)
  const anyChange = changed || master.volume !== DEFAULT_MASTER.volume

  useEffect(() => {
    peekMaster()?.setBypass(before)
  }, [before])
  useEffect(() => () => peekMaster()?.setBypass(false), [])

  return (
    <div className="master">
      <div className="master-out">
        <Meter />
        <label className="master-vol" title="How loud everything is. Keep the light out of the red.">
          <input
            type="range"
            min={-24}
            max={6}
            step={0.5}
            value={master.volume}
            aria-label="Master volume"
            onChange={(e) => setMaster({ volume: Number(e.target.value) }, 'master-volume')}
            onPointerUp={() => useStore.getState().endGesture()}
            onDoubleClick={() => setMaster({ volume: 0 })}
          />
          <span className="knob-label">Volume</span>
          <span className="knob-val mono">
            {master.volume > 0 ? '+' : ''}
            {master.volume.toFixed(1)} dB
          </span>
        </label>
      </div>
      <div className="master-knobs">
        {KNOBS.map((k) => (
          <KnobControl key={k.key} k={k} value={master[k.key]} />
        ))}
      </div>
      <div className="master-side">
        <button
          className={`btn small ${before ? 'solid' : ''}`}
          aria-pressed={before}
          disabled={!changed && !before}
          onClick={() => {
            getMaster()
            setBefore(!before)
          }}
          title="Switch the master effects off and on to hear what they do"
        >
          {before ? 'Hearing: before' : 'Before / after'}
        </button>
        <button className="btn small ghost" disabled={!anyChange} onClick={() => setMaster({ ...DEFAULT_MASTER })} title="Put every master control back to where it started">
          Reset
        </button>
      </div>
    </div>
  )
}
