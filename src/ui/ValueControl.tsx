import { useEffect, useRef } from 'react'
import { useStore } from '../store'
import { overdriven } from './overdrive'

/** Point on the knob's circle (100 × 100 box) at an angle in degrees, 0 = straight up. */
const pt = (deg: number, r: number) => {
  const a = ((deg - 90) * Math.PI) / 180
  return `${(50 + r * Math.cos(a)).toFixed(1)} ${(50 + r * Math.sin(a)).toFixed(1)}`
}
const arc = (from: number, to: number, r: number) => {
  if (Math.abs(to - from) < 0.5) return ''
  const [a, b] = from < to ? [from, to] : [to, from]
  return `M${pt(a, r)}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${pt(b, r)}`
}

export type ValueProps = {
  label: string
  value: number
  min: number
  max: number
  step?: number
  /** Value for double-click; also where the value arc starts when it sits inside the range (Pan, Pitch). */
  def?: number
  onChange: (v: number) => void
  /** Called once when a turn ends (the undo step is already closed then). */
  onCommit?: () => void
  format?: (v: number) => string
  size?: 30 | 40 | 56
  title?: string
  disabled?: boolean
  /** Custom double-click reset (instead of def). */
  onReset?: () => void
  /** The range with Overdrive on: true = far past the normal one, or its own [min, max]. */
  over?: boolean | readonly [number, number]
  /** 'fader' is always an upright fader. Otherwise the "Controls" setting decides: knob or slider. */
  look?: 'fader'
}

/** What every look needs: the value, how to change it, and the text beside it. */
type LookProps = {
  value: number
  min: number
  max: number
  step: number
  def?: number
  size: number
  disabled?: boolean
  text: string
  label: string
  set: (v: number) => void
  end: () => void
  reset: () => void
}

/**
 * The one control for a value. Dragging, the mouse wheel (Shift: fine), arrow keys and double-click
 * to reset work the same in every look, and one turn is one undo step.
 * A new look is one more small component like KnobLook that takes LookProps.
 */
export function ValueControl({ label, value, min: min0, max: max0, step = 0.01, def, onChange, onCommit, format, size = 40, title, disabled, onReset, over, look }: ValueProps) {
  const sliders = useStore((s) => s.options.controls === 'sliders')
  const od = useStore((s) => s.options.overdrive)
  const [min, max] = !od || !over ? [min0, max0] : over === true ? overdriven(true, min0, max0) : over
  const text = format ? format(value) : String(Math.round(value * 100) / 100)
  const end = () => {
    useStore.getState().endGesture()
    onCommit?.()
  }
  const reset = () => {
    if (disabled || (!onReset && def === undefined)) return
    // A step of its own, not part of the turn before it.
    useStore.getState().endGesture()
    if (onReset) onReset()
    else onChange(def!)
    end()
  }
  const box = useRef<HTMLLabelElement>(null)
  const live = useRef({ value, min, max, step, onChange, end, disabled })
  live.current = { value, min, max, step, onChange, end, disabled }
  // Mouse wheel: 50 notches over the whole range. A native listener, so the page doesn't scroll.
  useEffect(() => {
    const el = box.current
    if (!el) return
    let t = 0
    let v: number | null = null
    const stop = () => {
      clearTimeout(t)
      if (v === null) return
      v = null
      live.current.end()
    }
    const wheel = (e: WheelEvent) => {
      const k = live.current
      // Shift + wheel comes as sideways scrolling in some browsers.
      const dy = e.deltaY || e.deltaX
      if (k.disabled || !dy) return
      e.preventDefault()
      const base = v ?? k.value
      const d = ((k.max - k.min) / (e.shiftKey ? 500 : 50)) * (dy < 0 ? 1 : -1)
      let next = Math.round((base + d) / k.step) * k.step
      if (Math.abs(next - base) < k.step / 2) next = base + Math.sign(d) * k.step
      v = Number(Math.min(k.max, Math.max(k.min, next)).toFixed(6))
      k.onChange(v)
      clearTimeout(t)
      t = window.setTimeout(stop, 400)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', wheel)
      stop()
    }
  }, [])
  const Look = look === 'fader' ? FaderLook : sliders ? SliderLook : KnobLook
  return (
    <label ref={box} className={`dd-cell ${look === 'fader' ? 'fader' : sliders ? 'dd-slider' : ''}`} title={title} data-disabled={disabled || undefined}>
      <span>{label}</span>
      <Look {...{ value, min, max, step, def, size, disabled, text, label, set: onChange, end, reset }} />
      <span>{text}</span>
    </label>
  )
}

const RangeInput = ({ p, ...rest }: { p: LookProps } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <input type="range" min={p.min} max={p.max} step={p.step} value={p.value} disabled={p.disabled} aria-label={p.label} aria-valuetext={p.text} onChange={(e) => p.set(Number(e.target.value))} onKeyUp={p.end} {...rest} />
)
const SliderLook = (p: LookProps) => <RangeInput p={p} onPointerUp={p.end} onPointerCancel={p.end} onDoubleClick={p.reset} />
const FaderLook = (p: LookProps) => <RangeInput p={p} className="fader-input" onPointerUp={p.end} onPointerCancel={p.end} onDoubleClick={p.reset} />

function KnobLook({ value, min, max, step, def, size, disabled, set, end, reset, ...p }: LookProps) {
  const drag = useRef<{ y: number; v: number } | null>(null)
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step))
  const span = 270
  const frac = (Math.min(max, Math.max(min, value)) - min) / (max - min || 1)
  const deg = -135 + frac * span
  const zero = def !== undefined && def > min && def < max ? -135 + ((def - min) / (max - min)) * span : -135
  const stop = () => {
    if (!drag.current) return
    drag.current = null
    end()
  }
  return (
    <span
      className={`dd-knob s${size}`}
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return
        e.preventDefault()
        ;(e.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { y: e.clientY, v: value }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        const raw = d.v + ((d.y - e.clientY) / 200) * (max - min) * (e.shiftKey ? 0.1 : 1)
        set(clamp(raw))
        // Fine turning goes on from here, so letting go of Shift doesn't jump.
        if (e.shiftKey) drag.current = { y: e.clientY, v: Math.min(max, Math.max(min, raw)) }
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onDoubleClick={reset}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <path className="ring" d={arc(-135, 135, 45)} />
        <circle className="cap" cx="50" cy="50" r="33" />
        {arc(zero, deg, 45) && <path className="value" d={arc(zero, deg, 45)} />}
        <path className="hand" d={`M${pt(deg, 13)}L${pt(deg, 28)}`} />
      </svg>
      <RangeInput p={{ value, min, max, step, disabled, set, end, reset, size, ...p }} onPointerDown={(e) => e.preventDefault()} />
    </span>
  )
}
