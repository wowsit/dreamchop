import { useEffect, useRef, useState } from 'react'
import { useStore, type FxSlot, type FxType } from '../store'
import { FX, fxInfo, newFx } from '../project/fxList'
import { Slider } from './SoundEditor'
import './FxRack.css'

const GROUPS = ['Color', 'Punch', 'Space', 'Motion']

/** The effects on one sound level: add, turn on/off, change, reorder, remove. */
export function FxRack({ fx, onChange, onEnd }: { fx: FxSlot[]; onChange: (fx: FxSlot[]) => void; onEnd?: () => void }) {
  const [adding, setAdding] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!adding) return
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setAdding(false)
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setAdding(false)
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [adding])

  const set = (i: number, patch: Partial<FxSlot>) => onChange(fx.map((f, j) => (j === i ? { ...f, ...patch } : f)))
  const add = (t: FxType) => {
    onChange([...fx, newFx(t)])
    useStore.getState().endGesture()
    setAdding(false)
    setTimeout(() => onEnd?.(), 50)
  }

  return (
    <div className="fx-rack">
      <div className="fx-head" ref={box}>
        <b>Effects</b>
        <button className="btn ghost small" onClick={() => setAdding(!adding)} aria-expanded={adding}>
          + Add
        </button>
        {adding && (
          <div className="fx-menu" role="menu">
            {GROUPS.map((g) => (
              <div key={g} className="fx-group">
                <span className="fx-group-name">{g}</span>
                {FX.filter((x) => x.group === g).map((x) => (
                  <button key={x.type} role="menuitem" className="fx-item" title={x.hint} onClick={() => add(x.type)}>
                    {x.name}
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
      {fx.map((f, i) => {
        const info = fxInfo(f.type)
        return (
          <div key={f.id} className={`fx-slot ${f.on ? '' : 'off'}`}>
            <div className="fx-slot-head" title={info.hint}>
              <label className="fx-on">
                <input
                  type="checkbox"
                  checked={f.on}
                  onChange={() => {
                    set(i, { on: !f.on })
                    useStore.getState().endGesture()
                    setTimeout(() => onEnd?.(), 50)
                  }}
                  aria-label={`${info.name} on`}
                />
                <span>{info.name}</span>
              </label>
              {i > 0 && (
                <button
                  className="fx-icon"
                  aria-label="Move up"
                  title="Move up (effects run top to bottom)"
                  onClick={() => {
                    const next = fx.slice()
                    ;[next[i - 1], next[i]] = [next[i], next[i - 1]]
                    onChange(next)
                    useStore.getState().endGesture()
                  }}
                >
                  ↑
                </button>
              )}
              <button
                className="fx-icon"
                aria-label={`Remove ${info.name}`}
                title="Remove"
                onClick={() => {
                  onChange(fx.filter((_, j) => j !== i))
                  useStore.getState().endGesture()
                }}
              >
                ×
              </button>
            </div>
            {f.on &&
              info.params.map((p) =>
                p.steps ? (
                  <div key={p.key} className="field-row" title={p.hint}>
                    <span>{p.label}</span>
                    <div className="segmented small fx-steps">
                      {p.steps.map((s) => (
                        <button
                          key={s.v}
                          className={Math.abs((f.p[p.key] ?? p.def) - s.v) < 1e-6 ? 'on' : ''}
                          onClick={() => {
                            set(i, { p: { ...f.p, [p.key]: s.v } })
                            useStore.getState().endGesture()
                            setTimeout(() => onEnd?.(), 50)
                          }}
                        >
                          {s.l}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <Slider
                    key={p.key}
                    label={p.label}
                    title={p.hint}
                    min={p.min}
                    max={p.max}
                    step={(p.max - p.min) / 100 >= 0.1 ? 0.1 : 0.01}
                    value={f.p[p.key] ?? p.def}
                    format={p.fmt}
                    onChange={(v) => set(i, { p: { ...f.p, [p.key]: v } })}
                    onEnd={onEnd}
                    reset={() => set(i, { p: { ...f.p, [p.key]: p.def } })}
                  />
                ),
              )}
          </div>
        )
      })}
    </div>
  )
}
