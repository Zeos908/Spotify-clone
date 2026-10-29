import { createStore, del, entries, get, set } from 'idb-keyval'
import type { Track } from '../types'

/**
 * The user's own audio files, kept in IndexedDB so they survive reloads
 * without ever leaving the browser.
 */

export interface LocalRecord {
  track: Track
  fileName: string
  size: number
  addedAt: number
  audio: Blob
  cover?: Blob
}

const store = createStore('oto-local-files', 'files')

export const AUDIO_ACCEPT = 'audio/*,.mp3,.m4a,.aac,.flac,.ogg,.oga,.opus,.wav,.weba,.webm'

const AUDIO_EXT = /\.(mp3|m4a|mp4|aac|flac|ogg|oga|opus|wav|weba|webm)$/i

export function isAudioFile(file: File): boolean {
  return file.type.startsWith('audio/') || AUDIO_EXT.test(file.name)
}

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** "Artist - Title.mp3" → { artist, title } when the file has no tags. */
export function guessFromFileName(name: string): { title: string; artist: string } {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim()
  const m = /^(?:\d+[\s.-]+)?(.+?)\s+-\s+(.+)$/.exec(base)
  if (m) return { artist: m[1].trim(), title: m[2].trim() }
  return { artist: 'Unknown artist', title: base.replace(/^\d+[\s.-]+/, '') || base }
}

function audioDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio()
    const url = URL.createObjectURL(blob)
    const done = (d: number) => {
      URL.revokeObjectURL(url)
      resolve(Number.isFinite(d) ? d : 0)
    }
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => done(audio.duration)
    audio.onerror = () => done(0)
    audio.src = url
  })
}

async function readFile(file: File): Promise<LocalRecord> {
  const guess = guessFromFileName(file.name)
  let title = guess.title
  let artist = guess.artist
  let album = ''
  let duration = 0
  let cover: Blob | undefined

  try {
    const { parseBlob, selectCover } = await import('music-metadata')
    const meta = await parseBlob(file, { duration: true })
    title = meta.common.title?.trim() || title
    artist = meta.common.artist?.trim() || meta.common.albumartist?.trim() || artist
    album = meta.common.album?.trim() || ''
    duration = meta.format.duration ?? 0
    const pic = selectCover(meta.common.picture)
    if (pic) cover = new Blob([pic.data as BlobPart], { type: pic.format || 'image/jpeg' })
  } catch {
    // Unreadable tags: fall back to the file name.
  }
  if (!duration) duration = await audioDuration(file)

  const id = `local:${newId()}`
  return {
    track: {
      id,
      source: 'local',
      title,
      artist,
      album,
      cover: '',
      coverLarge: '',
      duration: Math.round(duration),
    },
    fileName: file.name,
    size: file.size,
    addedAt: Date.now(),
    audio: file,
    cover,
  }
}

export async function loadAll(): Promise<LocalRecord[]> {
  const all = await entries<string, LocalRecord>(store)
  return all.map(([, r]) => r).sort((a, b) => b.addedAt - a.addedAt)
}

/** Imports files, skipping ones already in the library (same name + size). */
export async function importFiles(
  files: File[],
  existing: Array<Pick<LocalRecord, 'fileName' | 'size'>>,
  onProgress?: (done: number, total: number) => void,
): Promise<LocalRecord[]> {
  const seen = new Set(existing.map((e) => `${e.fileName}:${e.size}`))
  const todo = files.filter((f) => isAudioFile(f) && !seen.has(`${f.name}:${f.size}`))
  const added: LocalRecord[] = []
  for (let i = 0; i < todo.length; i++) {
    const record = await readFile(todo[i])
    await set(record.track.id, record, store)
    added.push(record)
    onProgress?.(i + 1, todo.length)
  }
  return added
}

export function getRecord(id: string): Promise<LocalRecord | undefined> {
  return get<LocalRecord>(id, store)
}

export function removeRecord(id: string): Promise<void> {
  return del(id, store)
}
