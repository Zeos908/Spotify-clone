import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { RecentContext, Track, UserPlaylist } from '../types'

interface LibraryState {
  liked: Track[]
  playlists: UserPlaylist[]
  recent: RecentContext[]
  /** Albums, artists and Deezer playlists added to Your Library. */
  saved: RecentContext[]
  toggleLike: (track: Track) => void
  createPlaylist: (name?: string, tracks?: Track[]) => string
  updatePlaylist: (id: string, patch: Partial<Pick<UserPlaylist, 'name' | 'description'>>) => void
  deletePlaylist: (id: string) => void
  addToPlaylist: (id: string, tracks: Track[]) => number
  removeFromPlaylist: (id: string, index: number) => void
  pushRecent: (ctx: RecentContext) => void
  toggleSaved: (ctx: RecentContext) => void
  forgetTrack: (trackId: string) => void
}

function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

export const useLibrary = create<LibraryState>()(
  persist(
    (set, get) => ({
      liked: [],
      playlists: [],
      recent: [],
      saved: [],

      toggleLike: (track) =>
        set((s) =>
          s.liked.some((t) => t.id === track.id)
            ? { liked: s.liked.filter((t) => t.id !== track.id) }
            : { liked: [track, ...s.liked] },
        ),

      createPlaylist: (name, tracks = []) => {
        const id = newId()
        const n = get().playlists.length + 1
        set((s) => ({
          playlists: [
            { id, name: name ?? `My Playlist #${n}`, description: '', tracks, createdAt: Date.now() },
            ...s.playlists,
          ],
        }))
        return id
      },

      updatePlaylist: (id, patch) =>
        set((s) => ({ playlists: s.playlists.map((p) => (p.id === id ? { ...p, ...patch } : p)) })),

      deletePlaylist: (id) =>
        set((s) => ({
          playlists: s.playlists.filter((p) => p.id !== id),
          recent: s.recent.filter((r) => !(r.kind === 'user-playlist' && r.id === id)),
        })),

      /** Adds tracks not already in the playlist; returns how many were added. */
      addToPlaylist: (id, tracks) => {
        const playlist = get().playlists.find((p) => p.id === id)
        if (!playlist) return 0
        const have = new Set(playlist.tracks.map((t) => t.id))
        const fresh = tracks.filter((t) => !have.has(t.id))
        if (fresh.length)
          set((s) => ({
            playlists: s.playlists.map((p) => (p.id === id ? { ...p, tracks: [...p.tracks, ...fresh] } : p)),
          }))
        return fresh.length
      },

      removeFromPlaylist: (id, index) =>
        set((s) => ({
          playlists: s.playlists.map((p) =>
            p.id === id ? { ...p, tracks: p.tracks.filter((_, i) => i !== index) } : p,
          ),
        })),

      pushRecent: (ctx) =>
        set((s) => ({
          recent: [ctx, ...s.recent.filter((r) => !(r.kind === ctx.kind && r.id === ctx.id))].slice(0, 12),
        })),

      toggleSaved: (ctx) =>
        set((s) =>
          s.saved.some((r) => r.kind === ctx.kind && r.id === ctx.id)
            ? { saved: s.saved.filter((r) => !(r.kind === ctx.kind && r.id === ctx.id)) }
            : { saved: [ctx, ...s.saved] },
        ),

      /** Removes a deleted local file from likes and playlists. */
      forgetTrack: (trackId) =>
        set((s) => ({
          liked: s.liked.filter((t) => t.id !== trackId),
          playlists: s.playlists.map((p) => ({ ...p, tracks: p.tracks.filter((t) => t.id !== trackId) })),
        })),
    }),
    { name: 'oto:library' },
  ),
)

export const useIsLiked = (trackId: string | undefined) =>
  useLibrary((s) => !!trackId && s.liked.some((t) => t.id === trackId))

export const useIsSaved = (kind: RecentContext['kind'], id: string) =>
  useLibrary((s) => s.saved.some((r) => r.kind === kind && r.id === id))
