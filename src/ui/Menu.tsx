import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { keyOf, type ActionId } from './actions'
import { useKeys } from './keys'

/** Where a menu opens: at the mouse, or below a button. */
export type MenuAt = { x: number; y: number } | RefObject<HTMLElement | null>

/**
 * The one menu. It always stays on the screen, and closes on a click outside, Esc, resize or
 * scrolling the page behind it. ↑ and ↓ move through it.
 * `panel`: it holds settings instead of a list (then it is a dialog for screen readers).
 */
export function Menu({ at, onClose, children, label, panel, right, className = '' }: { at: MenuAt; onClose: () => void; children: ReactNode; label: string; panel?: boolean; right?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const close = useRef(onClose)
  close.current = onClose
  const anchor = 'current' in at ? at : null
  const x = 'current' in at ? 0 : at.x
  const y = 'current' in at ? 0 : at.y

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const place = () => {
      const a = anchor?.current?.getBoundingClientRect()
      const left = a ? (right ? a.right - el.offsetWidth : a.left) : x
      let top = a ? a.bottom + 4 : y
      // No room below the button: open above it.
      if (a && top + el.offsetHeight > innerHeight - 8 && a.top - 4 - el.offsetHeight > 8) top = a.top - 4 - el.offsetHeight
      const next = { x: Math.max(8, Math.min(left, innerWidth - el.offsetWidth - 8)), y: Math.max(8, Math.min(top, innerHeight - el.offsetHeight - 8)) }
      setPos((p) => (p && p.x === next.x && p.y === next.y ? p : next))
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(el)
    return () => ro.disconnect()
  }, [anchor, x, y, right])

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    if (!panel) box.current?.focus({ preventScroll: true })
    const outside = (e: Event) => {
      const t = e.target as Node
      // The button that opened it closes it by itself.
      if (!box.current?.contains(t) && !anchor?.current?.contains(t)) close.current()
    }
    const away = () => close.current()
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('wheel', outside, { passive: true, capture: true })
    window.addEventListener('resize', away)
    const el = box.current
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('wheel', outside, { capture: true })
      window.removeEventListener('resize', away)
      if (el?.contains(document.activeElement) || document.activeElement === document.body) before?.focus?.({ preventScroll: true })
    }
  }, [anchor, panel])

  const step = (d: number) => {
    const f = [...(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])]
    if (!f.length) return
    const i = f.indexOf(document.activeElement as HTMLElement)
    f[i < 0 ? (d > 0 ? 0 : f.length - 1) : (i + d + f.length) % f.length].focus()
  }
  useKeys('menu', { 'app.close': () => onClose(), ...(panel ? {} : { 'menu.up': () => step(-1), 'menu.down': () => step(1) }) }, { modal: true })

  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  return createPortal(
    <div
      ref={box}
      className={`menu-box ${panel ? 'panel-menu' : ''} ${className}`}
      role={panel ? 'dialog' : 'menu'}
      aria-label={label}
      tabIndex={-1}
      style={pos ? { left: pos.x, top: pos.y } : { visibility: 'hidden' }}
      // A menu belongs to the window that opened it, but its clicks don't.
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
      onMouseDown={stop}
      onClick={stop}
      onDoubleClick={stop}
      onKeyDown={stop}
      onContextMenu={(e) => (e.preventDefault(), e.stopPropagation())}
    >
      {children}
    </div>,
    document.body,
  )
}

/** One line in a menu, with its key on the right if it has one. */
export function MenuItem({ children, onClick, action, on, danger, disabled, title }: { children: ReactNode; onClick: () => void; action?: ActionId; on?: boolean; danger?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button type="button" role="menuitem" className={`menu-item ${on ? 'chosen' : ''} ${danger ? 'danger' : ''}`} onClick={onClick} disabled={disabled} title={title}>
      <span>{children}</span>
      {action && <kbd>{keyOf(action)}</kbd>}
    </button>
  )
}
export const MenuLine = () => <div className="menu-line" role="separator" />
