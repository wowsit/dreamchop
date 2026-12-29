import { useEffect, useRef } from 'react'
import { useRange } from './overdrive'
import { useStore, type MasterFx } from '../store'
import { peekMaster } from '../audio/engine'
import './Master.css'

const setMaster = (patch: Partial<MasterFx>, key?: string) =>
  useStore.getState().update((p) => {
    Object.assign(p.master, patch)
  }, key)

/** A round knob: drag up/down (Shift = fine), mouse wheel, arrow keys; double-click resets. */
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
/** Output: level meter and the overall volume. Effects live on pads and clips now. */
export function MasterPanel() {
  const master = useStore((s) => s.project.master)
  const [vlo, vhi] = useRange(-24, 6)
  return (
    <div className="master compact">
      <div className="master-out">
        <Meter />
        <label className="master-vol" title="How loud everything is. Keep the light out of the red.">
          <input
            type="range"
            min={vlo}
            max={vhi}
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
    </div>
  )
}
