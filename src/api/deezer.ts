import { jsonp } from './jsonp'
import type {
  AlbumDetail,
  AlbumSummary,
  ArtistDetail,
  ArtistSummary,
  PlaylistDetail,
  PlaylistSummary,
  SearchResults,
  Track,
} from '../types'

const BASE = 'https://api.deezer.com'
const CACHE_TTL_MS = 10 * 60 * 1000

/* ---------- Raw API shapes (only the fields we use) ---------- */

interface DzError {
  error: { type: string; message: string; code: number }
}
interface DzList<T> {
  data: T[]
  total?: number
}
interface DzArtist {
  id: number
  name: string
  picture_medium?: string
  picture_big?: string
  picture_xl?: string
  nb_fan?: number
  nb_album?: number
}
interface DzAlbumRef {
  id: number
  title: string
  cover_medium?: string
  cover_big?: string
  cover_xl?: string
}
interface DzTrack {
  id: number
  title: string
  title_short?: string
  duration: number
  preview?: string
  explicit_lyrics?: boolean
  readable?: boolean
  artist: { id: number; name: string }
  album?: DzAlbumRef
}
interface DzAlbum extends DzAlbumRef {
  artist?: { id: number; name: string }
  release_date?: string
  record_type?: string
  label?: string
  duration?: number
  fans?: number
  tracks?: DzList<DzTrack>
}
interface DzPlaylist {
  id: number
  title: string
  description?: string
  duration?: number
  fans?: number
  nb_tracks?: number
  picture_medium?: string
  picture_big?: string
  picture_xl?: string
  user?: { name: string }
  creator?: { name: string }
  tracks?: DzList<DzTrack>
}

export class DeezerError extends Error {
  code: number
  constructor(message: string, code: number) {
    super(message)
    this.code = code
  }
}

const cache = new Map<string, { at: number; value: Promise<unknown> }>()

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function request<T>(path: string, attempt = 0): Promise<T> {
  const res = await jsonp<T | DzError>(`${BASE}${path}`)
  if (res && typeof res === 'object' && 'error' in res) {
    // Code 4 is Deezer's "quota exceeded" (50 requests / 5 s): back off and retry.
    if (res.error.code === 4 && attempt < 3) {
      await sleep(1200 * (attempt + 1))
      return request<T>(path, attempt + 1)
    }
    throw new DeezerError(res.error.message || 'Deezer request failed', res.error.code)
  }
  return res as T
}

function get<T>(path: string): Promise<T> {
  const hit = cache.get(path)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value as Promise<T>
  const value = request<T>(path)
  cache.set(path, { at: Date.now(), value })
  value.catch(() => cache.delete(path))
  return value
}

/* ---------- Mappers ---------- */

export function mapTrack(t: DzTrack, album?: DzAlbumRef): Track {
  const a = t.album ?? album
  return {
    id: `dz:${t.id}`,
    source: 'deezer',
    title: t.title,
    artist: t.artist.name,
    artistId: t.artist.id,
    album: a?.title ?? '',
    albumId: a?.id,
    cover: a?.cover_medium ?? '',
    coverLarge: a?.cover_xl ?? a?.cover_big ?? a?.cover_medium ?? '',
    duration: t.duration,
    previewUrl: t.preview || undefined,
    explicit: t.explicit_lyrics,
  }
}

export function mapArtist(a: DzArtist): ArtistSummary {
  return {
    id: a.id,
    name: a.name,
    picture: a.picture_medium ?? '',
    pictureLarge: a.picture_xl ?? a.picture_big ?? a.picture_medium ?? '',
    fans: a.nb_fan,
    albums: a.nb_album,
  }
}

export function mapAlbum(a: DzAlbum): AlbumSummary {
  return {
    id: a.id,
    title: a.title,
    cover: a.cover_medium ?? '',
    coverLarge: a.cover_xl ?? a.cover_big ?? a.cover_medium ?? '',
    artist: a.artist?.name,
    artistId: a.artist?.id,
    releaseDate: a.release_date,
    recordType: a.record_type,
  }
}

export function mapPlaylist(p: DzPlaylist): PlaylistSummary {
  return {
    id: p.id,
    title: p.title,
    cover: p.picture_medium ?? '',
    coverLarge: p.picture_xl ?? p.picture_big ?? p.picture_medium ?? '',
    owner: p.creator?.name ?? p.user?.name,
    trackCount: p.nb_tracks,
  }
}

const playable = (t: DzTrack) => t.readable !== false

/* ---------- Endpoints ---------- */

const q = (s: string) => encodeURIComponent(s)

export async function search(query: string): Promise<SearchResults> {
  const [tracks, artists, albums, playlists] = await Promise.all([
    get<DzList<DzTrack>>(`/search?q=${q(query)}&limit=25`),
    get<DzList<DzArtist>>(`/search/artist?q=${q(query)}&limit=12`),
    get<DzList<DzAlbum>>(`/search/album?q=${q(query)}&limit=12`),
    get<DzList<DzPlaylist>>(`/search/playlist?q=${q(query)}&limit=12`),
  ])
  return {
    tracks: tracks.data.filter(playable).map((t) => mapTrack(t)),
    artists: artists.data.map(mapArtist),
    albums: albums.data.map(mapAlbum),
    playlists: playlists.data.map(mapPlaylist),
  }
}

export async function getArtist(id: number): Promise<ArtistSummary> {
  return mapArtist(await get<DzArtist>(`/artist/${id}`))
}

export async function getArtistDetail(id: number): Promise<ArtistDetail> {
  const [artist, top, albums, related, playlists] = await Promise.all([
    get<DzArtist>(`/artist/${id}`),
    get<DzList<DzTrack>>(`/artist/${id}/top?limit=10`),
    get<DzList<DzAlbum>>(`/artist/${id}/albums?limit=50`),
    get<DzList<DzArtist>>(`/artist/${id}/related?limit=12`).catch(() => ({ data: [] })),
    get<DzList<DzPlaylist>>(`/artist/${id}/playlists?limit=12`).catch(() => ({ data: [] })),
  ])
  return {
    ...mapArtist(artist),
    top: top.data.filter(playable).map((t) => mapTrack(t)),
    albumList: albums.data.map(mapAlbum),
    related: related.data.map(mapArtist),
    playlists: playlists.data.map(mapPlaylist),
  }
}

export async function getAlbum(id: number): Promise<AlbumDetail> {
  const a = await get<DzAlbum>(`/album/${id}`)
  const tracks = (a.tracks?.data ?? []).filter(playable).map((t) => mapTrack(t, a))
  return {
    ...mapAlbum(a),
    tracks,
    duration: a.duration ?? tracks.reduce((s, t) => s + t.duration, 0),
    label: a.label,
    fans: a.fans,
  }
}

export async function getPlaylist(id: number): Promise<PlaylistDetail> {
  const p = await get<DzPlaylist>(`/playlist/${id}`)
  const tracks = (p.tracks?.data ?? []).filter(playable).map((t) => mapTrack(t))
  return {
    ...mapPlaylist(p),
    description: p.description ?? '',
    tracks,
    duration: p.duration ?? tracks.reduce((s, t) => s + t.duration, 0),
    fans: p.fans,
  }
}

export async function getPlaylists(ids: number[]): Promise<PlaylistSummary[]> {
  const results = await Promise.allSettled(ids.map((id) => get<DzPlaylist>(`/playlist/${id}`)))
  return results.flatMap((r) => (r.status === 'fulfilled' ? [mapPlaylist(r.value)] : []))
}

export async function getArtists(ids: number[]): Promise<ArtistSummary[]> {
  const results = await Promise.allSettled(ids.map((id) => get<DzArtist>(`/artist/${id}`)))
  return results.flatMap((r) => (r.status === 'fulfilled' ? [mapArtist(r.value)] : []))
}
