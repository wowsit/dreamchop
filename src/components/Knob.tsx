import { useEffect, useRef } from 'react'
import { useStore } from '../store'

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

export type KnobProps = {
  label: string
  value: number
  min: number
  max: number
  step?: number
  /** Value for double-click; also where the value arc starts when it sits inside the range (Pan, Pitch). */
  def?: number
  onChange: (v: number) => void
  /** Called once when a drag (or key press) ends. */
  onCommit?: () => void
  format?: (v: number) => string
  size?: 30 | 40 | 56
  title?: string
  disabled?: boolean
  /** Custom double-click reset (instead of def). */
  onReset?: () => void
}

/**
 * The one control for a value: a knob (drag up or down over 200px, Shift for fine, arrow keys,
 * double-click resets) or, with the "Sliders" setting, a slider. Both use the same props.
 */
export function Knob({ label, value, min, max, step = 0.01, def, onChange, onCommit, format, size = 40, title, disabled, onReset }: KnobProps) {
  const sliders = useStore((s) => s.options.controls === 'sliders')
  const text = format ? format(value) : String(Math.round(value * 100) / 100)
  const drag = useRef<{ y: number; v: number } | null>(null)
  // Mouse wheel turns it: 50 notches over the whole range, Shift for fine. Native listener so the page doesn't scroll.
  const box = useRef<HTMLLabelElement>(null)
  const live = useRef({ value, min, max, step, onChange, onCommit, disabled })
  live.current = { value, min, max, step, onChange, onCommit, disabled }
  useEffect(() => {
    const el = box.current
    if (!el) return
    let t = 0
    let v: number | null = null
    const wheel = (e: WheelEvent) => {
      const k = live.current
      if (k.disabled || !e.deltaY) return
      e.preventDefault()
      const base = v ?? k.value
      const d = ((k.max - k.min) / (e.shiftKey ? 500 : 50)) * (e.deltaY < 0 ? 1 : -1)
      let next = Math.round((base + d) / k.step) * k.step
      if (Math.abs(next - base) < k.step / 2) next = base + Math.sign(d) * k.step
      next = Math.min(k.max, Math.max(k.min, next))
      v = Number(next.toFixed(6))
      k.onChange(v)
      clearTimeout(t)
      t = window.setTimeout(() => {
        v = null
        live.current.onCommit?.()
      }, 400)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', wheel)
      clearTimeout(t)
    }
  }, [sliders])
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step))
  const reset = () => {
    if (onReset) return onReset()
    if (def === undefined) return
    onChange(def)
    onCommit?.()
  }

  if (sliders)
    return (
      <label ref={box} className="dd-cell dd-slider" title={title} data-disabled={disabled || undefined}>
        <span>{label}</span>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-label={label}
          onChange={(e) => onChange(Number(e.target.value))}
          onPointerUp={() => onCommit?.()}
          onKeyUp={() => onCommit?.()}
          onDoubleClick={reset}
        />
        <span>{text}</span>
      </label>
    )

  const span = 270
  const frac = (Math.min(max, Math.max(min, value)) - min) / (max - min || 1)
  const deg = -135 + frac * span
  const zero = def !== undefined && def > min && def < max ? -135 + ((def - min) / (max - min)) * span : -135
  return (
    <label ref={box} className="dd-cell" title={title} data-disabled={disabled || undefined}>
      <span>{label}</span>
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
          const k = e.shiftKey ? 0.1 : 1
          onChange(clamp(d.v + ((d.y - e.clientY) / 200) * (max - min) * k))
          if (e.shiftKey) drag.current = { y: e.clientY, v: clamp(d.v + ((d.y - e.clientY) / 200) * (max - min) * k) }
        }}
        onPointerUp={() => {
          if (!drag.current) return
          drag.current = null
          onCommit?.()
        }}
        onDoubleClick={reset}
      >
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <path className="ring" d={arc(-135, 135, 45)} />
          <circle className="cap" cx="50" cy="50" r="33" />
          {arc(zero, deg, 45) && <path className="value" d={arc(zero, deg, 45)} />}
          <path className="hand" d={`M${pt(deg, 13)}L${pt(deg, 28)}`} />
        </svg>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-label={label}
          aria-valuetext={text}
          tabIndex={0}
          onChange={(e) => onChange(Number(e.target.value))}
          onKeyUp={() => onCommit?.()}
          onPointerDown={(e) => e.preventDefault()}
        />
      </span>
      <span>{text}</span>
    </label>
  )
}
