import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { cycleRepeat, nextIndex, prevIndex, shuffleKeepingFirst, type RepeatMode } from '../lib/queue'
import { engine, type EngineStatus, type SourceInfo } from '../player/engine'
import type { RecentContext, Track } from '../types'
import { useLibrary } from './library'
import { useLocal } from './local'
import { toast } from './toast'

interface PlayerState {
  queue: Track[]
  /** Original order while shuffle is on, so turning it off restores it. */
  unshuffled: Track[] | null
  index: number
  context: RecentContext | null
  status: EngineStatus
  shuffle: boolean
  repeat: RepeatMode
  volume: number
  muted: boolean
  position: number
  duration: number
  source: SourceInfo

  /** Starts `tracks` at `startIndex` (a random one if shuffling and none given). */
  playTracks: (tracks: Track[], startIndex?: number, context?: RecentContext | null) => void
  toggle: () => void
  next: (auto?: boolean) => void
  prev: () => void
  seek: (seconds: number) => void
  setVolume: (volume: number) => void
  toggleMute: () => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  jumpTo: (index: number) => void
  addToQueue: (tracks: Track[]) => void
  playNext: (tracks: Track[]) => void
  removeFromQueue: (index: number) => void
  selectVideo: (videoId: string) => void
}

const EMPTY_SOURCE: SourceInfo = { mode: null, video: null, candidates: [], notice: null }
const MAX_PERSISTED = 500

let errorStreak = 0

export const usePlayer = create<PlayerState>()(
  persist(
    (set, get) => {
      const load = (index: number) => {
        const track = get().queue[index]
        if (!track) return
        set({ index, position: 0, duration: track.duration })
        void engine.load(track, true)
      }

      return {
        queue: [],
        unshuffled: null,
        index: -1,
        context: null,
        status: 'idle',
        shuffle: false,
        repeat: 'off',
        volume: 0.8,
        muted: false,
        position: 0,
        duration: 0,
        source: EMPTY_SOURCE,

        playTracks: (tracks, startIndex, context = null) => {
          if (!tracks.length) return
          const { shuffle } = get()
          const start = startIndex ?? (shuffle ? Math.floor(Math.random() * tracks.length) : 0)
          const queue = shuffle ? shuffleKeepingFirst(tracks, start) : tracks.slice()
          set({ queue, unshuffled: shuffle ? tracks.slice() : null, context })
          if (context) useLibrary.getState().pushRecent(context)
          errorStreak = 0
          load(shuffle ? 0 : start)
        },

        toggle: () => {
          const { queue, index, status } = get()
          const track = queue[index]
          if (!track) return
          if (engine.loadedTrackId !== track.id || status === 'error') load(index)
          else if (status === 'playing' || status === 'loading') engine.pause()
          else engine.play()
        },

        next: (auto = false) => {
          const { queue, index, repeat } = get()
          const i = nextIndex(index, queue.length, repeat, auto)
          if (i === -1) {
            // End of the queue: stop and rewind, like Spotify.
            engine.pause()
            engine.seek(0)
            set({ status: 'paused', position: 0 })
          } else if (i === index && auto) {
            engine.seek(0)
            engine.play()
          } else {
            load(i)
          }
        },

        prev: () => {
          const { queue, index, repeat, position } = get()
          const i = prevIndex(index, queue.length, repeat, position)
          if (i === -1) return
          if (i === index) {
            if (engine.loadedTrackId === queue[index]?.id) engine.seek(0)
            else load(index)
          } else {
            load(i)
          }
        },

        seek: (seconds) => {
          set({ position: seconds })
          engine.seek(seconds)
        },

        setVolume: (volume) => {
          const v = Math.min(1, Math.max(0, volume))
          set({ volume: v, muted: v === 0 })
          engine.setVolume(v, v === 0)
        },

        toggleMute: () => {
          const { muted, volume } = get()
          // Unmuting from zero volume jumps back to something audible.
          const v = !muted ? volume : volume || 0.5
          set({ muted: !muted, volume: v })
          engine.setVolume(v, !muted)
        },

        toggleShuffle: () => {
          const { shuffle, queue, index, unshuffled } = get()
          if (!shuffle) {
            set({ shuffle: true, unshuffled: queue.slice(), queue: shuffleKeepingFirst(queue, index), index: queue.length ? 0 : -1 })
          } else {
            const current = queue[index]
            const restored = unshuffled ?? queue
            const i = current ? restored.findIndex((t) => t.id === current.id) : -1
            set({ shuffle: false, unshuffled: null, queue: restored, index: i >= 0 ? i : Math.min(index, restored.length - 1) })
          }
        },

        cycleRepeat: () => set((s) => ({ repeat: cycleRepeat(s.repeat) })),

        jumpTo: (index) => load(index),

        addToQueue: (tracks) => {
          set((s) => ({
            queue: [...s.queue, ...tracks],
            unshuffled: s.unshuffled ? [...s.unshuffled, ...tracks] : null,
            index: s.index < 0 ? 0 : s.index,
          }))
          toast(tracks.length === 1 ? 'Added to queue' : `Added ${tracks.length} songs to queue`)
        },

        playNext: (tracks) => {
          set((s) => {
            const at = s.index + 1
            const queue = [...s.queue.slice(0, at), ...tracks, ...s.queue.slice(at)]
            let unshuffled = s.unshuffled
            if (unshuffled) {
              const cur = s.queue[s.index]
              const u = cur ? unshuffled.findIndex((t) => t.id === cur.id) + 1 : unshuffled.length
              unshuffled = [...unshuffled.slice(0, u), ...tracks, ...unshuffled.slice(u)]
            }
            return { queue, unshuffled, index: s.index < 0 ? 0 : s.index }
          })
          toast(tracks.length === 1 ? 'Playing next' : `${tracks.length} songs playing next`)
        },

        removeFromQueue: (i) =>
          set((s) => {
            if (i === s.index || i < 0 || i >= s.queue.length) return s
            const removed = s.queue[i]
            let unshuffled = s.unshuffled
            if (unshuffled) {
              const u = unshuffled.findIndex((t) => t.id === removed.id)
              if (u >= 0) unshuffled = unshuffled.filter((_, k) => k !== u)
            }
            return { queue: s.queue.filter((_, k) => k !== i), unshuffled, index: i < s.index ? s.index - 1 : s.index }
          }),

        selectVideo: (videoId) => engine.selectVideo(videoId),
      }
    },
    {
      name: 'oto:player',
      partialize: (s) => {
        const from = Math.max(0, s.index - 50)
        return {
          queue: s.queue.slice(from, from + MAX_PERSISTED),
          unshuffled: s.unshuffled?.slice(0, MAX_PERSISTED) ?? null,
          index: s.index - from,
          context: s.context,
          shuffle: s.shuffle,
          repeat: s.repeat,
          volume: s.volume,
          muted: s.muted,
        }
      },
    },
  ),
)

export const useCurrentTrack = () => usePlayer((s) => s.queue[s.index] as Track | undefined)

export const useIsPlaying = () => usePlayer((s) => s.status === 'playing' || s.status === 'loading')

/** True when this context (album, playlist…) is the one currently playing. */
export const useContextPlaying = (kind: RecentContext['kind'], id: string) =>
  usePlayer((s) => s.context?.kind === kind && s.context.id === id && (s.status === 'playing' || s.status === 'loading'))

/* ---------- Wire the engine to the store ---------- */

engine.setListener({
  status: (status) => {
    if (status === 'playing') errorStreak = 0
    usePlayer.setState({ status })
  },
  time: (position, duration) => usePlayer.setState({ position, duration }),
  ended: () => usePlayer.getState().next(true),
  source: (source) => usePlayer.setState({ source }),
  warn: (message) => toast(message),
  error: (message) => {
    toast(message)
    errorStreak++
    const { index, queue } = usePlayer.getState()
    const failedId = queue[index]?.id
    // Skip past unplayable songs, but don't spin forever through a broken queue.
    if (errorStreak < 3 && index + 1 < queue.length)
      setTimeout(() => {
        const s = usePlayer.getState()
        if (s.queue[s.index]?.id === failedId && s.status === 'error') s.next()
      }, 1200)
  },
})

{
  const { volume, muted } = usePlayer.getState()
  engine.setVolume(volume, muted)
}

/* ---------- OS media controls & tab title ---------- */

function updateMediaSession() {
  const s = usePlayer.getState()
  const track = s.queue[s.index]
  const playing = s.status === 'playing' || s.status === 'loading'
  document.title = track && playing ? `${track.title} • ${track.artist}` : 'Oto — J-pop player'
  if (!('mediaSession' in navigator)) return
  const art = track ? track.coverLarge || useLocal.getState().covers[track.id] || '' : ''
  navigator.mediaSession.metadata = track
    ? new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: art ? [{ src: art, sizes: '512x512' }] : [],
      })
    : null
  navigator.mediaSession.playbackState = track ? (playing ? 'playing' : 'paused') : 'none'
}

let lastKey = ''
usePlayer.subscribe((s) => {
  const key = `${s.queue[s.index]?.id}|${s.status}`
  if (key !== lastKey) {
    lastKey = key
    updateMediaSession()
  }
})

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession
  const safe = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
    try {
      ms.setActionHandler(action, handler)
    } catch {
      // Action not supported by this browser.
    }
  }
  const playing = () => ['playing', 'loading'].includes(usePlayer.getState().status)
  safe('play', () => !playing() && usePlayer.getState().toggle())
  safe('pause', () => playing() && usePlayer.getState().toggle())
  safe('nexttrack', () => usePlayer.getState().next())
  safe('previoustrack', () => usePlayer.getState().prev())
  safe('seekto', (d) => d.seekTime != null && usePlayer.getState().seek(d.seekTime))
}
