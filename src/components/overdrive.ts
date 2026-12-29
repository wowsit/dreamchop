import { useStore } from '../store'

/**
 * Overdrive mode: sliders reach far past their normal range. A 0…1 slider goes to 3, a slider
 * around zero (like -12…+12) goes three times as far each way.
 */
export function overdriven(on: boolean, min: number, max: number): [number, number] {
  if (!on) return [min, max]
  const span = max - min
  return min < 0 ? [min - span, max + span] : [min, max + span * 2]
}

export function useRange(min: number, max: number): [number, number] {
  const on = useStore((s) => s.options.overdrive)
  return overdriven(on, min, max)
}
