import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMenu, type MenuItem } from '../store/menu'

/** The single popover menu used for track/playlist "…" and right-click menus. */
export function MenuHost() {
  const open = useMenu((s) => s.open)
  const close = useMenu((s) => s.close)
  const ref = useRef<HTMLDivElement>(null)
  const [stack, setStack] = useState<MenuItem[][]>([])
  const [pos, setPos] = useState({ left: 0, top: 0 })

  useEffect(() => setStack(open ? [open.items] : []), [open])

  // Keep the menu inside the viewport.
  useLayoutEffect(() => {
    if (!open || !ref.current) return
    const { width, height } = ref.current.getBoundingClientRect()
    const x = open.align === 'right' ? open.x - width : open.x
    const left = Math.max(8, Math.min(x, window.innerWidth - width - 8))
    const top = Math.max(8, Math.min(open.y, window.innerHeight - height - 8))
    setPos({ left, top })
  }, [open, stack])

  useEffect(() => {
    if (!open) return
    const onDown = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('wheel', close, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('wheel', close)
    }
  }, [open, close])

  if (!open || !stack.length) return null
  const items = stack[stack.length - 1]

  return createPortal(
    <div className="menu" ref={ref} role="menu" style={pos}>
      {stack.length > 1 && (
        <button className="menu-item menu-back" role="menuitem" onClick={() => setStack((s) => s.slice(0, -1))}>
          <ChevronLeft size={16} /> Back
        </button>
      )}
      {items.map((item, i) => (
        <button
          key={i}
          role="menuitem"
          className={`menu-item ${item.danger ? 'menu-item--danger' : ''}`}
          onClick={() => {
            if (item.submenu) setStack((s) => [...s, item.submenu!])
            else {
              close()
              item.onSelect?.()
            }
          }}
        >
          <span className="menu-icon">{item.icon}</span>
          <span className="menu-label">{item.label}</span>
          {item.checked && <Check size={16} className="menu-check" />}
          {item.submenu && <ChevronRight size={16} />}
        </button>
      ))}
    </div>,
    document.body,
  )
}
