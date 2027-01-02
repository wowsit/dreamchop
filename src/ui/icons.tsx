/** Every line icon, drawn on a 16 × 16 grid. */
const ICONS = {
  close: 'M4 4l8 8M12 4l-8 8',
  gear: 'M8 5.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4',
  save: 'M3 2.5h8l2.5 2.5v8.5h-11zM5.5 2.5v3.5h5v-3.5M5 13.5v-4h6v4',
  dice: 'M3 2.5h10v11H3zM6 6h.01M10 6h.01M8 8h.01M6 10h.01M10 10h.01',
  stop: 'M4 4h8v8H4z',
  repeat: 'M3 7a4 4 0 0 1 4-4h5M10 1l2 2-2 2M13 9a4 4 0 0 1-4 4H4M6 15l-2-2 2-2',
  mute: 'M2 6v4h2.5L8 13V3L4.5 6zM11 6l4 4M15 6l-4 4',
  reverse: 'M7 4L2.5 8 7 12zM13.5 4L9 8l4.5 4z',
  join: 'M2 4h4v8H2M14 4h-4v8h4M6 8h4',
  split: 'M8 1v14M4 5L1.5 8 4 11M12 5l2.5 3L12 11',
  cut: 'M4 2l6.4 8.2M12 2L5.6 10.2M4.2 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4M11.8 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
  trash: 'M3 4h10M6 4V2.5h4V4M4.5 4l.6 9.5h5.8L11.5 4',
  loop: 'M3 7V6a2 2 0 0 1 2-2h7l-2-2M13 9v1a2 2 0 0 1-2 2H4l2 2',
  select: 'M4.5 2.5v10l2.6-2.4 1.8 3.9 1.7-.8-1.8-3.8 3.6-.2z',
  automation: 'M2 12l4-6 3 3 5-6',
  zoomOut: 'M3.5 8h9',
  zoomIn: 'M3.5 8h9M8 3.5v9',
  fit: 'M2.5 3v10M13.5 3v10M5 8h6M6.8 6.2L5 8l1.8 1.8M9.2 6.2L11 8l-1.8 1.8',
  keyboard: 'M1.5 4h13v8h-13zM4 7h1M7 7h1M10 7h1M5 9.5h6',
} as const
export type IconName = keyof typeof ICONS

export function Icon({ name, d, size = 16 }: { name?: IconName; d?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={name ? ICONS[name] : d} />
    </svg>
  )
}
const Solid = ({ d, size }: { d: string; size: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d={d} />
  </svg>
)
export const PlayIcon = ({ size = 14 }: { size?: number }) => <Solid size={size} d="M4 1.5L14 8L4 14.5Z" />
export const PauseIcon = ({ size = 14 }: { size?: number }) => <Solid size={size} d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" />
export const StopIcon = ({ size = 14 }: { size?: number }) => <Solid size={size} d="M3 3h10v10H3z" />
