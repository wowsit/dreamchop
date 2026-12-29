import { useEffect, useMemo, useRef, useState } from 'react'
import { useArrangement, useStore, type AutomationParam, type Draft, type Id, type Project } from '../store'
import { barToBeat, beatToBar, beatsPerBar } from '../project/sound'
import { snap } from '../project/playlist'
import { livePosition } from '../audio/transport'
import { PARAMS, valueAt } from '../audio/automation'
import './Automation.css'

const LANE_H = 150
const PAD_Y = 10
const KEYS: AutomationParam[] = ['volume', 'pan', 'highCut', 'saturation']

/** value <-> 0..1 (0 = bottom). The filter uses an exponential mapping. */
const toNorm = (p: AutomationParam, v: number) => {
  const { min, max } = PARAMS[p]
  return p === 'highCut' ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min)
}
const fromNorm = (p: AutomationParam, n: number) => {
  const { min, max } = PARAMS[p]
  const c = Math.max(0, Math.min(1, n))
  return p === 'highCut' ? min * Math.pow(max / min, c) : min + c * (max - min)
}
const fmt = (p: AutomationParam, v: number) =>
  p === 'volume' ? `${v.toFixed(1)} dB` : p === 'pan' ? (Math.abs(v) < 0.005 ? 'Center' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v) * 100)}`) : p === 'highCut' ? (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`) : `${Math.round(v * 100)}%`

const yOf = (p: AutomationParam, v: number) => PAD_Y + (1 - toNorm(p, v)) * (LANE_H - 2 * PAD_Y)
const valOf = (p: AutomationParam, y: number) => {
  const v = fromNorm(p, 1 - (y - PAD_Y) / (LANE_H - 2 * PAD_Y))
  return p === 'highCut' ? Math.round(v) : Math.round(v * 1000) / 1000
}

const arrOf = (p: Draft<Project>) => p.arrangements.find((a) => a.id === p.arrangementId) ?? p.arrangements[0]
const laneOf = (p: Draft<Project>, trackId: Id, param: AutomationParam) => arrOf(p).tracks.find((t) => t.id === trackId)?.automation.find((l) => l.param === param)

const AU_HINTS: Record<string, string> = {
  volume: 'Make the track louder or quieter over time',
  pan: 'Move the track left or right over time',
  highCut: 'Make the track duller (lower) or brighter (higher) over time',
  saturation: 'Add warm distortion over time',
}

export function Automation() {
  const advanced = useStore((s) => s.options.advanced)
  return advanced ? <Panel /> : null
}

function Panel() {
  const arr = useArrangement()
  const update = useStore((s) => s.update)
  const [trackId, setTrackId] = useState<Id>('')
  const [param, setParam] = useState<AutomationParam>('volume')
  const [ppb, setPpb] = useState(22)
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const ppbRef = useRef(ppb)
  ppbRef.current = ppb

  const track = arr.tracks.find((t) => t.id === trackId) ?? arr.tracks[0]
  const lane = track?.automation.find((l) => l.param === param)
  const points = useMemo(() => [...(lane?.points ?? [])].sort((a, b) => a.beat - b.beat), [lane])

  const last = points.length ? points[points.length - 1].beat : 0
  const end = Math.max(barToBeat(arr, 64), last + barToBeat(arr, 16))
  const width = end * ppb

  const bars = useMemo(() => {
    const out: { beat: number; n: number }[] = []
    for (let n = 0; ; n++) {
      const beat = barToBeat(arr, n)
      if (beat > end) break
      out.push({ beat, n })
    }
    return out
  }, [arr, end])
  const labelEvery = ppb * 4 < 40 ? 4 : ppb * 4 < 70 ? 2 : 1

  // Playhead, moved every frame.
  useEffect(() => {
    let raf = 0
    const tick = () => {
      if (playhead.current) playhead.current.style.transform = `translateX(${livePosition() * ppb}px)`
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [ppb])

  // Wheel zooms around the mouse.
  useEffect(() => {
    const sc = scroller.current
    if (!sc) return
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      e.preventDefault()
      const x = e.clientX - sc.getBoundingClientRect().left + sc.scrollLeft
      const beat = x / ppbRef.current
      const next = Math.max(2, Math.min(400, ppbRef.current * Math.exp(-e.deltaY * 0.0025)))
      ppbRef.current = next
      setPpb(next)
      requestAnimationFrame(() => (sc.scrollLeft = Math.max(0, beat * next - (x - sc.scrollLeft))))
    }
    sc.addEventListener('wheel', onWheel, { passive: false })
    return () => sc.removeEventListener('wheel', onWheel)
  })

  if (!track) return null
  const tid = track.id

  const addLane = () =>
    update((p) => {
      const t = arrOf(p).tracks.find((x) => x.id === tid)
      if (t && !t.automation.some((l) => l.param === param)) t.automation.push({ param, points: [], shown: true })
    })
  const clearLane = () =>
    update((p) => {
      const l = laneOf(p, tid, param)
      if (l) l.points = []
    })
  const removeLane = () =>
    update((p) => {
      const t = arrOf(p).tracks.find((x) => x.id === tid)
      if (t) t.automation = t.automation.filter((l) => l.param !== param)
    })

  const localXY = (e: { clientX: number; clientY: number }) => {
    const r = (e as unknown as { currentTarget: HTMLElement }).currentTarget.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const addPoint = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !lane) return
    const { x, y } = localXY(e)
    const beat = Math.max(0, snap(x / ppb))
    const value = valOf(param, y)
    update((p) => {
      const l = laneOf(p, tid, param)
      if (!l) return
      l.points.push({ beat, value })
      l.points.sort((a, b) => a.beat - b.beat)
    })
  }

  const startDrag = (e: React.PointerEvent, idx: number) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const body = (e.currentTarget as HTMLElement).parentElement!
    const key = `auto-${tid}-${param}-${Date.now()}`
    const original = points[idx]
    let cur = original
    const move = (ev: PointerEvent) => {
      const r = body.getBoundingClientRect()
      const beat = Math.max(0, snap((ev.clientX - r.left) / ppbRef.current))
      const value = valOf(param, Math.max(0, Math.min(LANE_H, ev.clientY - r.top)))
      update((p) => {
        const l = laneOf(p, tid, param)
        if (!l) return
        const i = l.points.findIndex((q) => q.beat === cur.beat && q.value === cur.value)
        if (i < 0) return
        l.points[i].beat = beat
        l.points[i].value = value
        l.points.sort((a, b) => a.beat - b.beat)
      }, key)
      cur = { beat, value }
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      useStore.getState().endGesture()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const removePoint = (e: React.SyntheticEvent, idx: number) => {
    e.preventDefault()
    e.stopPropagation()
    const pt = points[idx]
    update((p) => {
      const l = laneOf(p, tid, param)
      if (!l) return
      const i = l.points.findIndex((q) => q.beat === pt.beat && q.value === pt.value)
      if (i >= 0) l.points.splice(i, 1)
    })
    setHover(null)
  }

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!points.length) return setHover(null)
    const { x } = localXY(e)
    setHover({ x, y: e.clientY - e.currentTarget.getBoundingClientRect().top, text: fmt(param, valueAt(points, x / ppb)) })
  }

  const line = points.length
    ? [`0,${yOf(param, points[0].value)}`, ...points.map((p) => `${p.beat * ppb},${yOf(param, p.value)}`), `${width},${yOf(param, points[points.length - 1].value)}`].join(' ')
    : ''

  return (
    <section className="au">
      <div className="au-bar">
        <h3>Automation</h3>
        <select value={track.id} onChange={(e) => setTrackId(e.target.value)} aria-label="Track">
          {arr.tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <div className="au-params">
          {KEYS.map((k) => (
            <button key={k} className={k === param ? 'on' : ''} onClick={() => setParam(k)} title={AU_HINTS[k]}>
              {PARAMS[k].label}
              {track.automation.find((l) => l.param === k)?.points.length ? <span className="au-dot" /> : null}
            </button>
          ))}
        </div>
        <span className="au-spacer" />
        {lane ? (
          <>
            <button onClick={clearLane} disabled={!points.length}>
              Clear
            </button>
            <button onClick={removeLane}>Remove lane</button>
          </>
        ) : (
          <button onClick={addLane}>Add lane</button>
        )}
      </div>
      <div className="au-scroll" ref={scroller}>
        <div className="au-inner" style={{ width }}>
          <div className="au-ruler">
            {bars.map((b) =>
              b.n % labelEvery === 0 ? (
                <span key={b.n} className="au-bar-label" style={{ left: b.beat * ppb }}>
                  {b.n + 1}
                </span>
              ) : null,
            )}
          </div>
          <div className={`au-body ${lane ? '' : 'off'}`} style={{ height: LANE_H }} onPointerDown={addPoint} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
            {bars.map((b) => (
              <div key={b.n} className="au-grid" style={{ left: b.beat * ppb }} />
            ))}
            {ppb >= 12 &&
              bars.flatMap((b) => {
                const n = Math.round(beatsPerBar(beatToBar(arr, b.beat + 0.001).sig))
                return Array.from({ length: n - 1 }, (_, i) => <div key={`${b.n}.${i}`} className="au-grid beat" style={{ left: (b.beat + i + 1) * ppb }} />)
              })}
            {lane ? (
              <>
                <svg className="au-svg" width={width} height={LANE_H}>
                  <polyline points={line} fill="none" stroke="var(--ink)" strokeWidth={1.5} />
                </svg>
                {points.map((p, i) => (
                  <div
                    key={i}
                    className="au-pt"
                    style={{ left: p.beat * ppb, top: yOf(param, p.value) }}
                    title={fmt(param, p.value)}
                    onPointerDown={(e) => startDrag(e, i)}
                    onDoubleClick={(e) => removePoint(e, i)}
                    onContextMenu={(e) => removePoint(e, i)}
                    onPointerMove={(e) => {
                      e.stopPropagation()
                      setHover({ x: p.beat * ppb, y: yOf(param, p.value), text: fmt(param, p.value) })
                    }}
                  />
                ))}
              </>
            ) : (
              <div className="au-empty">Add a lane to automate {PARAMS[param].label.toLowerCase()} on {track.name}.</div>
            )}
            {hover && lane && (
              <div className="au-tip" style={{ left: hover.x + 10, top: Math.max(0, hover.y - 24) }}>
                {hover.text}
              </div>
            )}
            <div className="au-playhead" ref={playhead} />
          </div>
        </div>
      </div>
    </section>
  )
}
