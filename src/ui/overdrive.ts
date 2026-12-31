/**
 * Overdrive mode: values reach far past their normal range. A 0…1 control goes to 3, one
 * around zero (like -12…+12) goes three times as far each way.
 */
export function overdriven(on: boolean, min: number, max: number): [number, number] {
  if (!on) return [min, max]
  const span = max - min
  return min < 0 ? [min - span, max + span] : [min, max + span * 2]
}
