export type TrackSource = 'deezer' | 'local'

export interface Track {
  /** Unique across sources: `dz:<deezer id>` or `local:<uuid>`. */
  id: string
  source: TrackSource
  title: string
  artist: string
  artistId?: number
  album: string
  albumId?: number
  /** Cover art URL. Empty for local tracks; their art is resolved at runtime. */
  cover: string
  coverLarge: string
  /** Full song length in seconds. */
  duration: number
  /** 30 second Deezer preview clip. */
  previewUrl?: string
  explicit?: boolean
}

export interface ArtistSummary {
  id: number
  name: string
  picture: string
  pictureLarge: string
  fans?: number
  albums?: number
}

export interface AlbumSummary {
  id: number
  title: string
  cover: string
  coverLarge: string
  artist?: string
  artistId?: number
  releaseDate?: string
  recordType?: string
}

export interface PlaylistSummary {
  id: number
  title: string
  cover: string
  coverLarge: string
  owner?: string
  trackCount?: number
}

export interface AlbumDetail extends AlbumSummary {
  tracks: Track[]
  duration: number
  label?: string
  fans?: number
}

export interface PlaylistDetail extends PlaylistSummary {
  description: string
  tracks: Track[]
  duration: number
  fans?: number
}

export interface ArtistDetail extends ArtistSummary {
  top: Track[]
  albumList: AlbumSummary[]
  related: ArtistSummary[]
  playlists: PlaylistSummary[]
}

export interface SearchResults {
  tracks: Track[]
  artists: ArtistSummary[]
  albums: AlbumSummary[]
  playlists: PlaylistSummary[]
}

export interface UserPlaylist {
  id: string
  name: string
  description: string
  tracks: Track[]
  createdAt: number
}

/** Something the user played from, shown under "Recently played". */
export interface RecentContext {
  kind: 'album' | 'artist' | 'playlist' | 'user-playlist' | 'liked' | 'local'
  id: string
  title: string
  subtitle: string
  cover: string
}
