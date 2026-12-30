import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore, type FxSlot, type FxType } from '../store'
import { FX, fxInfo, newFx } from '../project/fxList'
import { Slider } from './SoundEditor'
import './FxRack.css'

const GROUPS = ['Color', 'Punch', 'Space', 'Motion']
const FX_MIME = 'application/x-dreamchop-fx'

/** The effects on one sound level, as cards in a row: add, turn on/off, change, reorder, remove. */
export function FxRack({ fx, onChange, onEnd }: { fx: FxSlot[]; onChange: (fx: FxSlot[]) => void; onEnd?: () => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number; top: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const menuEl = useRef<HTMLDivElement>(null)

  // Below the button when it fits, else above it, else as far up as needed to stay on screen.
  useLayoutEffect(() => {
    const el = menuEl.current
    if (!menu || !el) return
    const h = el.offsetHeight
    const below = menu.y
    const above = menu.top - 4 - h
    const y = below + h <= window.innerHeight - 8 ? below : above >= 8 ? above : Math.max(8, window.innerHeight - 8 - h)
    el.style.top = `${y}px`
  }, [menu])
  const [over, setOver] = useState<number | null>(null)

  useEffect(() => {
    if (!menu) return
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setMenu(null)
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setMenu(null)
    }
    const away = () => setMenu(null)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('resize', away)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('resize', away)
    }
  }, [menu])

  const commit = () => {
    useStore.getState().endGesture()
    setTimeout(() => onEnd?.(), 50)
  }
  const set = (i: number, patch: Partial<FxSlot>) => onChange(fx.map((f, j) => (j === i ? { ...f, ...patch } : f)))
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= fx.length) return
    const next = fx.slice()
    const [f] = next.splice(from, 1)
    next.splice(to, 0, f)
    onChange(next)
    commit()
  }
  const add = (t: FxType) => {
    onChange([...fx, newFx(t)])
    setMenu(null)
    commit()
  }
  const openMenu = (el: HTMLElement) => {
    if (menu) return setMenu(null)
    // Fixed, so the window's edge never cuts it off.
    const r = el.getBoundingClientRect()
    const W = 300
    const x = Math.max(8, Math.min(window.innerWidth - W - 8, r.left))
    setMenu({ x, y: r.bottom + 4, top: r.top })
  }

  return (
    <div className="fx-rack" role="list" aria-label="Effects">
      {fx.map((f, i) => {
        const info = fxInfo(f.type)
        return (
          <div
            key={f.id}
            role="listitem"
            className={`fx-card ${f.on ? '' : 'off'} ${over === i ? 'drop' : ''}`}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(FX_MIME)) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              setOver(i)
            }}
            onDragLeave={() => setOver((o) => (o === i ? null : o))}
            onDrop={(e) => {
              setOver(null)
              const from = Number(e.dataTransfer.getData(FX_MIME))
              if (!Number.isNaN(from) && e.dataTransfer.types.includes(FX_MIME)) {
                e.preventDefault()
                move(from, i)
              }
            }}
          >
            <div className="fx-card-head" title={info.hint}>
              {fx.length > 1 && (
                <span
                  className="fx-grip"
                  role="button"
                  tabIndex={0}
                  draggable
                  aria-label={`Move ${info.name}`}
                  title="Drag to move (effects run left to right). Arrow keys move it too."
                  onDragStart={(e) => {
                    e.dataTransfer.setData(FX_MIME, String(i))
                    e.dataTransfer.effectAllowed = 'move'
                    const card = e.currentTarget.closest('.fx-card')
                    if (card) e.dataTransfer.setDragImage(card, 12, 12)
                  }}
                  onDragEnd={() => setOver(null)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                      e.preventDefault()
                      e.stopPropagation()
                      move(i, i - 1)
                    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                      e.preventDefault()
                      e.stopPropagation()
                      move(i, i + 1)
                    }
                  }}
                >
                  <svg width="8" height="12" viewBox="0 0 8 12" aria-hidden="true">
                    <g fill="currentColor">
                      <circle cx="2" cy="2" r="1.1" />
                      <circle cx="6" cy="2" r="1.1" />
                      <circle cx="2" cy="6" r="1.1" />
                      <circle cx="6" cy="6" r="1.1" />
                      <circle cx="2" cy="10" r="1.1" />
                      <circle cx="6" cy="10" r="1.1" />
                    </g>
                  </svg>
                </span>
              )}
              <button
                className={`fx-led ${f.on ? 'on' : ''}`}
                aria-pressed={f.on}
                aria-label={`${info.name} on`}
                title={f.on ? `Turn ${info.name} off` : `Turn ${info.name} on`}
                onClick={() => {
                  set(i, { on: !f.on })
                  commit()
                }}
              />
              <b className="fx-name">{info.name}</b>
              <button
                className="fx-x"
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
            <div className="fx-body">
              {info.params.map((p) =>
                p.steps ? (
                  <label key={p.key} className="fx-choice fx-choice" title={p.hint}>
                    <span>{p.label}</span>
                    <select
                      value={p.steps.find((s) => Math.abs((f.p[p.key] ?? p.def) - s.v) < 1e-6)?.v ?? p.def}
                      onChange={(e) => {
                        set(i, { p: { ...f.p, [p.key]: Number(e.target.value) } })
                        commit()
                      }}
                    >
                      {p.steps.map((s) => (
                        <option key={s.v} value={s.v}>
                          {s.l}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <Slider
                    key={p.key}
                    label={p.label}
                    title={p.hint}
                    size={30}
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
          </div>
        )
      })}
      <div className="fx-add" ref={box}>
        <button className="fx-add-btn" onClick={(e) => openMenu(e.currentTarget)} aria-expanded={!!menu} aria-haspopup="menu" title="Add an effect">
          <span>+ Effect</span>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {menu && (
          <div className="fx-menu" role="menu" ref={menuEl} style={{ left: menu.x, top: menu.y }}>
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
    </div>
  )
}
