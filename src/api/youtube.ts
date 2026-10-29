import { buildQuery, parseIsoDuration, rankCandidates, type VideoCandidate, type VideoInfo } from './match'
import { readJSON, removeKey, writeJSON } from '../lib/storage'
import type { Track } from '../types'

const API = 'https://www.googleapis.com/youtube/v3'
const CACHE_KEY = 'oto:yt-matches:v1'
const MAX_CACHE_ENTRIES = 3000

export type YouTubeErrorReason = 'quota' | 'key' | 'not-enabled' | 'referrer' | 'network' | 'other'

export class YouTubeError extends Error {
  reason: YouTubeErrorReason
  constructor(message: string, reason: YouTubeErrorReason) {
    super(message)
    this.reason = reason
  }
}

interface CacheEntry {
  /** Ranked candidates, best first. The user's manual pick is moved to the front. */
  c: VideoCandidate[]
  at: number
}

type Cache = Record<string, CacheEntry>

let memoryCache: Cache | null = null
const inflight = new Map<string, Promise<VideoCandidate[]>>()

function loadCache(): Cache {
  if (!memoryCache) memoryCache = readJSON<Cache>(CACHE_KEY, {})
  return memoryCache
}

function saveCache(cache: Cache) {
  const keys = Object.keys(cache)
  if (keys.length > MAX_CACHE_ENTRIES) {
    keys
      .sort((a, b) => cache[a].at - cache[b].at)
      .slice(0, keys.length - MAX_CACHE_ENTRIES)
      .forEach((k) => delete cache[k])
  }
  writeJSON(CACHE_KEY, cache)
}

export function cachedCandidates(trackId: string): VideoCandidate[] | undefined {
  return loadCache()[trackId]?.c
}

export function cacheSize(): number {
  return Object.keys(loadCache()).length
}

export function clearMatchCache() {
  memoryCache = {}
  removeKey(CACHE_KEY)
}

/** Remembers the user's choice of video for a track. */
export function preferVideo(trackId: string, videoId: string) {
  const cache = loadCache()
  const entry = cache[trackId]
  if (!entry) return
  const picked = entry.c.find((c) => c.videoId === videoId)
  if (!picked) return
  entry.c = [picked, ...entry.c.filter((c) => c.videoId !== videoId)]
  entry.at = Date.now()
  saveCache(cache)
}

/** Drops a video that turned out to be unplayable so it isn't tried again. */
export function forgetVideo(trackId: string, videoId: string) {
  const cache = loadCache()
  const entry = cache[trackId]
  if (!entry) return
  entry.c = entry.c.filter((c) => c.videoId !== videoId)
  saveCache(cache)
}

interface ApiErrorBody {
  error?: { code: number; message: string; errors?: Array<{ reason: string }> }
}

async function call<T>(path: string, params: Record<string, string>): Promise<T> {
  const url = `${API}/${path}?${new URLSearchParams(params)}`
  let res: Response
  try {
    res = await fetch(url)
  } catch {
    throw new YouTubeError('Could not reach YouTube', 'network')
  }
  const body = (await res.json().catch(() => ({}))) as T & ApiErrorBody
  if (!res.ok || body.error) {
    const reason = body.error?.errors?.[0]?.reason ?? ''
    const message = body.error?.message ?? `YouTube request failed (${res.status})`
    if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded' || reason === 'rateLimitExceeded')
      throw new YouTubeError("Today's YouTube API quota is used up", 'quota')
    if (reason === 'keyInvalid' || /api key not valid/i.test(message))
      throw new YouTubeError('The YouTube API key is not valid', 'key')
    if (reason === 'accessNotConfigured' || /has not been used|is disabled/i.test(message))
      throw new YouTubeError('YouTube Data API v3 is not enabled for this key', 'not-enabled')
    if (/referer|referrer/i.test(reason + message))
      throw new YouTubeError('This API key does not allow requests from this website', 'referrer')
    throw new YouTubeError(message, 'other')
  }
  return body
}

interface SearchResponse {
  items: Array<{
    id: { videoId?: string }
    snippet: {
      title: string
      channelTitle: string
      thumbnails?: Record<string, { url: string }>
    }
  }>
}

interface VideosResponse {
  items: Array<{ id: string; contentDetails?: { duration: string }; status?: { embeddable?: boolean } }>
}

/** Turns HTML entities in YouTube snippet titles ("&amp;", "&#39;") into text. */
function decodeEntities(s: string): string {
  const el = document.createElement('textarea')
  el.innerHTML = s
  return el.value
}

/**
 * Finds YouTube videos for a Deezer track, best match first. Costs 101 quota
 * units (search + video details) the first time; results are cached forever.
 */
export function findVideos(track: Track, apiKey: string): Promise<VideoCandidate[]> {
  const cached = cachedCandidates(track.id)
  if (cached && cached.length) return Promise.resolve(cached)

  const existing = inflight.get(track.id)
  if (existing) return existing

  const promise = (async () => {
    const search = await call<SearchResponse>('search', {
      part: 'snippet',
      type: 'video',
      maxResults: '8',
      videoEmbeddable: 'true',
      videoSyndicated: 'true',
      q: buildQuery(track),
      key: apiKey,
    })
    const hits = search.items.filter((i) => i.id.videoId)
    if (!hits.length) return []

    const details = await call<VideosResponse>('videos', {
      part: 'contentDetails,status',
      id: hits.map((h) => h.id.videoId!).join(','),
      key: apiKey,
    })
    const byId = new Map(details.items.map((d) => [d.id, d]))

    const videos: VideoInfo[] = hits
      .filter((h) => byId.get(h.id.videoId!)?.status?.embeddable !== false)
      .map((h) => {
        const thumbs = h.snippet.thumbnails ?? {}
        return {
          videoId: h.id.videoId!,
          title: decodeEntities(h.snippet.title),
          channel: decodeEntities(h.snippet.channelTitle),
          duration: parseIsoDuration(byId.get(h.id.videoId!)?.contentDetails?.duration ?? ''),
          thumbnail: (thumbs.medium ?? thumbs.default ?? { url: '' }).url,
        }
      })

    const ranked = rankCandidates(videos, track)
    const cache = loadCache()
    cache[track.id] = { c: ranked, at: Date.now() }
    saveCache(cache)
    return ranked
  })()

  inflight.set(track.id, promise)
  promise.finally(() => inflight.delete(track.id)).catch(() => {})
  return promise
}

/** Cheap call (1 unit) used by Settings to check a key. */
export async function testApiKey(apiKey: string): Promise<void> {
  await call('videos', { part: 'id', id: 'dQw4w9WgXcQ', key: apiKey })
}
