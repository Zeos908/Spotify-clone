import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type RightPanel = 'now' | 'queue' | null

interface UiState {
  rightPanel: RightPanel
  setRightPanel: (panel: RightPanel) => void
  /** Opens `panel`, or closes the right panel if it's already showing it. */
  toggleRightPanel: (panel: Exclude<RightPanel, null>) => void
}

const isNarrow = () => typeof matchMedia !== 'undefined' && matchMedia('(max-width: 900px)').matches

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      rightPanel: isNarrow() ? null : 'now',
      setRightPanel: (rightPanel) => set({ rightPanel }),
      toggleRightPanel: (panel) => set((s) => ({ rightPanel: s.rightPanel === panel ? null : panel })),
    }),
    {
      name: 'oto:ui',
      // On phones the panel is a full-screen overlay, so always start closed there.
      merge: (persisted, current) => ({ ...current, ...(persisted as object), ...(isNarrow() ? { rightPanel: null } : {}) }),
    },
  ),
)
