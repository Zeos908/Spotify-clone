import { create } from 'zustand'
import { importFiles, loadAll, removeRecord, type LocalRecord } from '../lib/localFiles'
import type { Track } from '../types'
import { useLibrary } from './library'
import { toast } from './toast'

type LocalMeta = Omit<LocalRecord, 'audio' | 'cover'>

interface LocalState {
  ready: boolean
  items: LocalMeta[]
  /** Object URLs for embedded cover art, keyed by track id. */
  covers: Record<string, string>
  importing: { done: number; total: number } | null
  init: () => Promise<void>
  add: (files: File[]) => Promise<void>
  remove: (id: string) => Promise<void>
}

function split(records: LocalRecord[]) {
  const covers: Record<string, string> = {}
  const items: LocalMeta[] = records.map(({ audio: _audio, cover, ...meta }) => {
    if (cover) covers[meta.track.id] = URL.createObjectURL(cover)
    return meta
  })
  return { items, covers }
}

let initPromise: Promise<void> | null = null

export const useLocal = create<LocalState>()((set, get) => ({
  ready: false,
  items: [],
  covers: {},
  importing: null,

  init: () => {
    initPromise ??= loadAll()
      .then((records) => set({ ...split(records), ready: true }))
      .catch(() => set({ ready: true }))
    return initPromise
  },

  add: async (files) => {
    await get().init()
    set({ importing: { done: 0, total: files.length } })
    try {
      const added = await importFiles(files, get().items, (done, total) => set({ importing: { done, total } }))
      const { items, covers } = split(added)
      set((s) => ({ items: [...items, ...s.items], covers: { ...s.covers, ...covers } }))
      const skipped = files.length - added.length
      toast(
        added.length
          ? `Added ${added.length} song${added.length === 1 ? '' : 's'}${skipped ? ` (${skipped} skipped)` : ''}`
          : 'No new audio files found',
      )
    } catch {
      toast("Couldn't save those files. The browser may be out of storage.")
    } finally {
      set({ importing: null })
    }
  },

  remove: async (id) => {
    await removeRecord(id)
    const url = get().covers[id]
    if (url) URL.revokeObjectURL(url)
    set((s) => {
      const covers = { ...s.covers }
      delete covers[id]
      return { items: s.items.filter((i) => i.track.id !== id), covers }
    })
    useLibrary.getState().forgetTrack(id)
  },
}))

export const useLocalTracks = (): Track[] => useLocal((s) => s.items).map((i) => i.track)
