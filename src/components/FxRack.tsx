import { useRef, useState } from 'react'
import { useStore, type FxSlot, type FxType } from '../store'
import { FX, fxInfo, newFx } from '../project/fxList'
import { ValueControl } from '../ui/ValueControl'
import { Button, Dropdown } from '../ui/parts'
import { Menu, MenuItem } from '../ui/Menu'
import './FxRack.css'

const GROUPS = ['Color', 'Punch', 'Space', 'Motion']
const FX_MIME = 'application/x-dreamchop-fx'

/** The effects on one sound level, as cards in a row: add, turn on/off, change, reorder, remove. */
export function FxRack({ fx, onChange, onEnd }: { fx: FxSlot[]; onChange: (fx: FxSlot[]) => void; onEnd?: () => void }) {
  const [menu, setMenu] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const [over, setOver] = useState<number | null>(null)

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
    setMenu(false)
    commit()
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
              <Button
                look="quiet"
                size="small"
                icon="close"
                title={`Delete ${info.name}`}
                onClick={() => {
                  onChange(fx.filter((_, j) => j !== i))
                  useStore.getState().endGesture()
                }}
              />
            </div>
            <div className="fx-body">
              {info.params.map((p) =>
                p.steps ? (
                  <label key={p.key} className="fx-choice" title={p.hint}>
                    <span>{p.label}</span>
                    <Dropdown
                      label={p.label}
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
                    </Dropdown>
                  </label>
                ) : (
                  <ValueControl
                    over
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
                    def={p.min < 0 && p.max > 0 ? 0 : undefined}
                    onCommit={onEnd}
                    onReset={() => set(i, { p: { ...f.p, [p.key]: p.def } })}
                  />
                ),
              )}
            </div>
          </div>
        )
      })}
      <button ref={addButton} className="fx-add-btn" onClick={() => setMenu(!menu)} aria-expanded={menu} aria-haspopup="menu" title="Add an effect">
        + Effect
      </button>
      {menu && (
        <Menu at={addButton} label="Add an effect" className="fx-menu" onClose={() => setMenu(false)}>
          {GROUPS.map((g) => (
            <div key={g} className="fx-group">
              <span className="fx-group-name">{g}</span>
              {FX.filter((x) => x.group === g).map((x) => (
                <MenuItem key={x.type} title={x.hint} onClick={() => add(x.type)}>
                  {x.name}
                </MenuItem>
              ))}
            </div>
          ))}
        </Menu>
      )}
    </div>
  )
}
