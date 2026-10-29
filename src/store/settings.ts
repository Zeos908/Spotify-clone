import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface SettingsState {
  /** YouTube Data API v3 key entered in Settings. */
  youtubeKey: string
  /** Play full songs through YouTube when a key is available. */
  fullSongs: boolean
  setYoutubeKey: (key: string) => void
  setFullSongs: (on: boolean) => void
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      youtubeKey: '',
      fullSongs: true,
      setYoutubeKey: (youtubeKey) => set({ youtubeKey: youtubeKey.trim() }),
      setFullSongs: (fullSongs) => set({ fullSongs }),
    }),
    { name: 'oto:settings' },
  ),
)

const ENV_KEY = (import.meta.env.VITE_YOUTUBE_API_KEY as string | undefined)?.trim() ?? ''

/** The key in Settings wins over the build-time `VITE_YOUTUBE_API_KEY`. */
export function effectiveYoutubeKey(state = useSettings.getState()): string {
  return state.youtubeKey || ENV_KEY
}

export const hasEnvKey = ENV_KEY.length > 0

/** True when songs will play in full via YouTube rather than as 30s previews. */
export function fullSongsEnabled(state = useSettings.getState()): boolean {
  return state.fullSongs && effectiveYoutubeKey(state).length > 0
}
