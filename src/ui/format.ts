/** How values are written, the same everywhere. */
export const signed = (v: number, digits = 0) => `${v > 0 ? '+' : ''}${v.toFixed(digits)}`
/** "+3 dB", "-1.5 dB" */
export const db = (v: number) => `${signed(v, Math.abs(v % 1) > 0.049 && Math.abs(v % 1) < 0.951 ? 1 : 0)} dB`
/** "35%" */
export const pct = (v: number) => `${Math.round(v * 100)}%`
/** "L20", "C", "R20" */
export const pan = (v: number) => (Math.abs(v) < 0.005 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`)
/** "+3 st" (half notes) */
export const semis = (v: number) => `${signed(v)} st`
/** "1.50×" */
export const times = (v: number) => `${v.toFixed(2)}×`
export const ms = (seconds: number) => `${Math.round(seconds * 1000)} ms`
export const hz = (v: number) => (v >= 1000 ? `${+(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`)
const count = (n: number, one: string) => `${+n.toFixed(2)} ${one}${Math.abs(n - 1) < 0.01 ? '' : 's'}`
export const beats = (n: number) => count(n, 'beat')
export const bars = (n: number) => count(n, 'bar')
/** "5 bars", "4 bars + 1.5 beats", "3 beats". bar: how many beats a bar has. */
export const barsAndBeats = (n: number, bar = 4) => {
  const whole = Math.floor((n + 0.005) / bar)
  const rest = n - whole * bar
  return !whole ? beats(n) : rest < 0.01 ? bars(whole) : `${bars(whole)} + ${beats(rest)}`
}
/** A place on a ruler in seconds: "0.5", "12", "1:05". step: from one number to the next. */
export const clock = (t: number, step = 1) => {
  const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2
  const m = Math.floor((t + 1e-6) / 60)
  const s = Math.max(0, t - m * 60).toFixed(digits)
  return m ? `${m}:${s.padStart(digits ? digits + 3 : 2, '0')}` : s
}
/** Whole bars from one bar on, else beats: "2 bars", "1.5 beats". bar: how many beats a bar has. */
export const barsOrBeats = (n: number, bar = 4) => (n > bar - 0.01 && Math.abs(n / bar - Math.round(n / bar)) < 0.01 ? bars(Math.round(n / bar)) : beats(n))
