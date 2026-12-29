import { useStore, type MasterFx } from '../store'

const FX: { key: keyof MasterFx; label: string; hint: string }[] = [
  { key: 'room', label: 'Room', hint: 'Echo, like a big room' },
  { key: 'tape', label: 'Tape', hint: 'Warm, wobbly, old-tape sound' },
  { key: 'muffle', label: 'Muffle', hint: 'Removes the highs' },
]

/** Master effects: on everything you hear and export. */
export function MasterPanel() {
  const master = useStore((s) => s.project.master)
  const update = useStore((s) => s.update)
  const set = (k: keyof MasterFx, v: number) =>
    update((p) => {
      p.master[k] = v
    }, `master-${k}`)
  return (
    <div className="fx">
      {FX.map((f) => (
        <label key={f.key} className="field-row" title={f.hint}>
          <span>{f.label}</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={master[f.key]}
            onChange={(e) => set(f.key, Number(e.target.value))}
            onPointerUp={() => useStore.getState().endGesture()}
            onDoubleClick={() => set(f.key, 0)}
          />
          <span className="mono val">{Math.round(master[f.key] * 100)}</span>
        </label>
      ))}
    </div>
  )
}
