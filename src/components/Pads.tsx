import { useEffect, useState } from 'react'
import { NUMPAD_ORDER, PAD_COLORS, padCount, padChops, padKeyLabel, usePadChops, useStore } from '../store'
import { hit, onHit } from '../audio/engine'
import { download, wavBlob } from '../audio/render'
import { sliceBuffer } from '../audio/sounds'

export function Pads() {
  const chops = usePadChops()
  const selected = useStore((s) => s.selectedPad)
  const layout = useStore((s) => s.options.layout)
  const pick = useStore((s) => s.options.chopStyle === 'pick')
  const order = layout === 'numpad' ? NUMPAD_ORDER : Array.from({ length: padCount(layout) }, (_, i) => i)
  const [flash, setFlash] = useState<Record<string, boolean>>({})

  useEffect(
    () =>
      onHit((row) => {
        setFlash((f) => ({ ...f, [row]: true }))
        setTimeout(() => setFlash((f) => ({ ...f, [row]: false })), 110)
      }),
    [],
  )

  return (
    <div className={`pads ${layout}`}>
      {order.map((i) => {
        const has = !!chops[i]
        return (
          <button
            key={i}
            className={`pad ${has ? '' : 'empty'} ${flash[`pad${i}`] ? 'hit' : ''} ${selected === i ? 'sel' : ''}`}
            style={{ '--c': PAD_COLORS[i] } as React.CSSProperties}
            disabled={!has && !pick}
            onPointerDown={() => pressPad(i)}
          >
            <span className="pad-n">{i + 1}</span>
            {!has && pick && <span className="pad-plus">+</span>}
            <span className="pad-k">{padKeyLabel(layout, i)}</span>
          </button>
        )
      })}
    </div>
  )
}

/** A pad with a sound plays it. In pick mode an empty pad opens the song view to choose its part. */
export function pressPad(i: number) {
  const st = useStore.getState()
  if (i >= padCount(st.options.layout)) return
  const has = !!usePadChopsNow()[i]
  if (!has) {
    if (st.options.chopStyle === 'pick') st.set({ picking: i, selectedPad: i })
    return
  }
  hit(`pad${i}`)
  st.set({ selectedPad: i })
}
const usePadChopsNow = () => padChops(useStore.getState())

export function PadInspector() {
  const i = useStore((s) => s.selectedPad)
  const pads = useStore((s) => s.pads)
  const source = useStore((s) => s.source)
  const setPad = useStore((s) => s.setPad)
  const pick = useStore((s) => s.options.chopStyle === 'pick')
  const chops = usePadChops()
  const chop = i === null ? undefined : chops[i]

  if (i === null || !chop || !source) {
    return (
      <div className="inspector empty-state">
        <p className="muted">
          {pick
            ? 'Press an empty pad (+) to choose a part of the song for it. Press a full pad to play it and change its sound here.'
            : 'Play a pad by clicking it or pressing its key. Then change its sound here.'}
        </p>
      </div>
    )
  }
  const pad = pads[i]

  return (
    <div className="inspector">
      <div className="insp-head">
        <span className="swatch" style={{ background: PAD_COLORS[i] }} />
        <b>Pad {i + 1}</b>
        <span className="muted mono">{(chop.end - chop.start).toFixed(2)}s</span>
      </div>

      <label className="field-row">
        <span>Pitch</span>
        <input
          type="range"
          min={-12}
          max={12}
          step={1}
          value={pad.pitch}
          onChange={(e) => setPad(i, { pitch: Number(e.target.value) })}
          onPointerUp={() => hit(`pad${i}`)}
          onDoubleClick={() => setPad(i, { pitch: 0 })}
        />
        <span className="mono val">{pad.pitch > 0 ? `+${pad.pitch}` : pad.pitch}</span>
      </label>

      <label className="field-row">
        <span>Volume</span>
        <input
          type="range"
          min={-24}
          max={6}
          step={1}
          value={pad.volume}
          onChange={(e) => setPad(i, { volume: Number(e.target.value) })}
          onDoubleClick={() => setPad(i, { volume: 0 })}
        />
        <span className="mono val">{pad.volume > 0 ? `+${pad.volume}` : pad.volume} dB</span>
      </label>

      <div className="insp-actions">
        <label className="check">
          <input
            type="checkbox"
            checked={pad.reverse}
            onChange={() => {
              setPad(i, { reverse: !pad.reverse })
              setTimeout(() => hit(`pad${i}`), 30)
            }}
          />
          Reverse
        </label>
        <button
          className="btn ghost"
          onClick={() =>
            download(wavBlob(sliceBuffer(source.buffer, chop.start, chop.end, pad.reverse)), `${source.name} - chop ${i + 1}.wav`)
          }
        >
          Save chop
        </button>
      </div>
      {pick && (
        <div className="insp-actions">
          <button className="btn" onClick={() => useStore.getState().set({ picking: i })}>
            Change part
          </button>
          <button
            className="btn ghost"
            onClick={() => {
              useStore.getState().setPick(i, null)
              useStore.getState().set({ selectedPad: null })
            }}
          >
            Clear pad
          </button>
        </div>
      )}
    </div>
  )
}
