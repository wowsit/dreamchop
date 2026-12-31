import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes } from 'react'
import { Icon, type IconName } from './icons'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** main: the one big thing to do. quiet: no background. danger: deletes something. */
  look?: 'normal' | 'main' | 'quiet' | 'danger'
  size?: 'small' | 'normal' | 'large'
  /** It is running or switched on (mint). */
  on?: boolean
  /** This one is picked, or its menu is open (dark). */
  chosen?: boolean
  icon?: IconName
  ref?: Ref<HTMLButtonElement>
}
/** Every normal button. With only an icon it needs a title, which is also its name for screen readers. */
export function Button({ look = 'normal', size = 'normal', on, chosen, icon, className = '', children, title, ...rest }: ButtonProps) {
  const cls = ['btn', look !== 'normal' && look, size !== 'normal' && size, on && 'on', chosen && 'chosen', icon && !children && 'only-icon', className].filter(Boolean).join(' ')
  const pressed = rest['aria-expanded'] === undefined && !rest.role ? (on ?? chosen) : undefined
  return (
    <button type="button" className={cls} title={title} aria-label={icon && !children ? title : undefined} aria-pressed={pressed} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  )
}

type Option<T> = { v: T; label: ReactNode; title?: string }
/** A few choices next to each other, one of them picked. */
export function Segmented<T extends string | number>({ value, options, onChange, label, title, disabled }: { value: T | null; options: readonly Option<T>[]; onChange: (v: T) => void; label: string; title?: string; disabled?: boolean }) {
  return (
    <div className="segmented" role="group" aria-label={label} title={title}>
      {options.map((o) => (
        <button type="button" key={String(o.v)} className={value === o.v ? 'chosen' : ''} aria-pressed={value === o.v} aria-label={typeof o.label === 'object' ? o.title : undefined} title={o.title} disabled={disabled} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** On or off. */
export function Toggle({ on, onChange, label, title, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; title?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} title={title} disabled={disabled} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  )
}
/** A switch with its name beside it. */
export function LabeledToggle({ label, title, ...rest }: Parameters<typeof Toggle>[0]) {
  return (
    <label className="toggle-row" title={title}>
      <Toggle label={label} {...rest} />
      <span>{label}</span>
    </label>
  )
}

/** The one dropdown. It uses the browser's own list, which works on phones and with the keyboard. */
export function Dropdown({ label, className = '', ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return <select className={`dropdown ${className}`} aria-label={label} {...rest} />
}

/** A row of colors to pick from. */
export function Swatches({ colors, value, onPick, disabled, label = 'Color' }: { colors: readonly string[]; value?: string | null; onPick: (c: string) => void; disabled?: boolean; label?: string }) {
  return (
    <div className="swatches" role="group" aria-label={label}>
      {colors.map((c, i) => (
        <button type="button" key={c} className={value === c ? 'chosen' : ''} style={{ background: c }} disabled={disabled} aria-pressed={value === c} aria-label={`${label} ${i + 1}`} title={label} onClick={() => onPick(c)} />
      ))}
    </div>
  )
}

/** A name being changed in place: Enter or clicking away keeps it, Esc cancels. `empty`: clearing it counts too. */
export function NameField({ value, onSave, onDone, empty, label = 'Name', className = '' }: { value: string; empty?: boolean; onSave: (v: string) => void; onDone: () => void; label?: string; className?: string }) {
  const done = useRef(false)
  const finish = (v: string | null) => {
    if (done.current) return
    done.current = true
    const name = v?.trim()
    if (name !== undefined && (name || empty) && name !== value) onSave(name)
    onDone()
  }
  return (
    <input
      className={`name-field ${className}`}
      defaultValue={value}
      aria-label={label}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish(null)
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  )
}

/** Mute and solo of a track. */
export function MuteSolo({ mute, solo, onMute, onSolo }: { mute: boolean; solo: boolean; onMute: () => void; onSolo: () => void }) {
  return (
    <>
      <Button size="small" className="ms" on={mute} onClick={onMute} title="Mute: silence this track" aria-label="Mute">
        M
      </Button>
      <Button size="small" className="ms" on={solo} onClick={onSolo} title="Solo: hear only this track" aria-label="Solo">
        S
      </Button>
    </>
  )
}

/** Two level bars. `read` gives left and right in dB; `light` also warns when it is too loud. */
export function Meter({ read, light, title = 'How loud it is right now', className = '' }: { read: () => readonly number[]; light?: boolean; title?: string; className?: string }) {
  const bars = useRef<(HTMLElement | null)[]>([])
  const warn = useRef<HTMLSpanElement>(null)
  const get = useRef(read)
  get.current = read
  useEffect(() => {
    let raf = 0
    let until = 0
    const tick = () => {
      const lv = get.current()
      lv.forEach((v, i) => bars.current[i]?.style.setProperty('--level', `${Math.max(0, Math.min(1, (v + 48) / 48)) * 100}%`))
      if (warn.current) {
        const now = performance.now()
        if (Math.max(...lv) > -1.5) until = now + 1200
        warn.current.classList.toggle('on', now < until)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <div className={`level ${className}`} title={title}>
      {light && <span className="level-light" ref={warn} />}
      <div className="level-bars">
        {[0, 1].map((i) => (
          <span key={i} className="level-bar" ref={(el) => void (bars.current[i] = el)}>
            <i />
          </span>
        ))}
      </div>
    </div>
  )
}

/** The round close button of windows and dialogs. */
export function CloseLight({ onClick, title = 'Close' }: { onClick: () => void; title?: string }) {
  return (
    <button type="button" className="dd-light" onClick={onClick} title={title} aria-label="Close">
      <Icon name="close" size={10} />
    </button>
  )
}

/** A button that asks once more before doing something that can't be undone. */
export function ConfirmButton({ label, confirmLabel, onConfirm }: { label: string; confirmLabel: string; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false)
  if (!asking)
    return (
      <Button size="small" look="danger" onClick={() => setAsking(true)}>
        {label}
      </Button>
    )
  return (
    <span className="confirm-row">
      <Button size="small" look="danger" className="sure" autoFocus onClick={() => (onConfirm(), setAsking(false))}>
        {confirmLabel}
      </Button>
      <Button size="small" onClick={() => setAsking(false)}>
        Cancel
      </Button>
    </span>
  )
}
