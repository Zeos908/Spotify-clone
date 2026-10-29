import type { MouseEvent, ReactNode } from 'react'
import { create } from 'zustand'

export interface MenuItem {
  label: string
  icon?: ReactNode
  onSelect?: () => void
  /** Selecting the item swaps the menu to these items (with a Back row). */
  submenu?: MenuItem[]
  danger?: boolean
  checked?: boolean
}

interface MenuState {
  /** `align: 'right'` puts the menu's right edge at x (under a button). */
  open: { x: number; y: number; align: 'left' | 'right'; items: MenuItem[] } | null
  show: (x: number, y: number, items: MenuItem[], align?: 'left' | 'right') => void
  close: () => void
}

export const useMenu = create<MenuState>()((set) => ({
  open: null,
  show: (x, y, items, align = 'left') => set({ open: { x, y, align, items } }),
  close: () => set({ open: null }),
}))

/** Opens a menu below a clicked button, or at the cursor for right-clicks. */
export function showMenu(e: MouseEvent, items: MenuItem[]) {
  e.preventDefault()
  e.stopPropagation()
  if (e.type === 'contextmenu') {
    useMenu.getState().show(e.clientX, e.clientY, items)
  } else {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    useMenu.getState().show(r.right, r.bottom + 4, items, 'right')
  }
}
