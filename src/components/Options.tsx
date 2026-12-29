import { useEffect, useRef, useState } from 'react'
import { useStore, type Layout } from '../store'

/** Preferences: pad layout and cut snapping. Kept across songs. */
export function Options() {
  const options = useStore((s) => s.options)
  const setOption = useStore((s) => s.setOption)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  const layouts: { id: Layout; label: string }[] = [
    { id: 'grid', label: '16 pads' },
    { id: 'numpad', label: 'Numpad 3×3' },
  ]

  return (
    <div className="menu" ref={box}>
      <button className="btn ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
        Options
      </button>
      {open && (
        <div className="menu-list options">
          <div className="opt">
            <span>Pads</span>
            <div className="segmented small">
              {layouts.map((l) => (
                <button key={l.id} className={options.layout === l.id ? 'on' : ''} onClick={() => setOption({ layout: l.id })}>
                  {l.label}
                </button>
              ))}
            </div>
            <p className="muted">{options.layout === 'numpad' ? 'Keys 1–9, laid out like a numpad.' : 'Keys 1234 / QWER / ASDF / ZXCV.'}</p>
          </div>
          <div className="opt">
            <span>Chopping</span>
            <div className="segmented small">
              <button className={options.chopStyle === 'pick' ? 'on' : ''} onClick={() => setOption({ chopStyle: 'pick' })}>
                Pick per pad
              </button>
              <button className={options.chopStyle === 'cuts' ? 'on' : ''} onClick={() => setOption({ chopStyle: 'cuts' })}>
                Cut a section
              </button>
            </div>
            <p className="muted">
              {options.chopStyle === 'pick'
                ? 'Press a pad, then choose its part of the song.'
                : 'Pick one section and cut it into pieces (Auto, Even or Tap).'}
            </p>
          </div>
          <label className="opt check">
            <input type="checkbox" checked={options.advanced} onChange={() => setOption({ advanced: !options.advanced })} />
            Show advanced tools
          </label>
          <label className="opt check">
            <input type="checkbox" checked={options.snap} onChange={() => setOption({ snap: !options.snap })} />
            Snap to the start of a sound
          </label>
        </div>
      )}
    </div>
  )
}
