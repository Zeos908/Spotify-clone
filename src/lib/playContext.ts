import { getAlbum, getArtistDetail, getPlaylist } from '../api/deezer'
import { useLibrary } from '../store/library'
import { useLocal } from '../store/local'
import { usePlayer } from '../store/player'
import { toast } from '../store/toast'
import type { AlbumSummary, ArtistSummary, PlaylistSummary, RecentContext, Track, UserPlaylist } from '../types'

/** Fetches the tracks behind an album/artist/playlist card. */
export async function tracksFor(ctx: RecentContext): Promise<Track[]> {
  switch (ctx.kind) {
    case 'album':
      return (await getAlbum(Number(ctx.id))).tracks
    case 'artist':
      return (await getArtistDetail(Number(ctx.id))).top
    case 'playlist':
      return (await getPlaylist(Number(ctx.id))).tracks
    case 'user-playlist':
      return useLibrary.getState().playlists.find((p) => p.id === ctx.id)?.tracks ?? []
    case 'liked':
      return useLibrary.getState().liked
    case 'local':
      await useLocal.getState().init()
      return useLocal.getState().items.map((i) => i.track)
  }
}

/** Card play buttons: pause if this context is playing, else start it. */
export async function playContext(ctx: RecentContext) {
  const player = usePlayer.getState()
  if (player.context?.kind === ctx.kind && player.context.id === ctx.id && player.queue.length) {
    player.toggle()
    return
  }
  try {
    const tracks = await tracksFor(ctx)
    if (!tracks.length) {
      toast('Nothing to play here yet')
      return
    }
    usePlayer.getState().playTracks(tracks, undefined, ctx)
  } catch {
    toast("Couldn't load that. Check your connection.")
  }
}

export function contextPath(ctx: Pick<RecentContext, 'kind' | 'id'>): string {
  switch (ctx.kind) {
    case 'album':
      return `/album/${ctx.id}`
    case 'artist':
      return `/artist/${ctx.id}`
    case 'playlist':
      return `/playlist/${ctx.id}`
    case 'user-playlist':
      return `/my-playlist/${ctx.id}`
    case 'liked':
      return '/collection/tracks'
    case 'local':
      return '/collection/local'
  }
}

export const LIKED_CONTEXT: RecentContext = {
  kind: 'liked',
  id: 'liked',
  title: 'Liked Songs',
  subtitle: 'Playlist',
  cover: '',
}

export const LOCAL_CONTEXT: RecentContext = {
  kind: 'local',
  id: 'local',
  title: 'Local Files',
  subtitle: 'Your music',
  cover: '',
}

export const albumContext = (a: AlbumSummary): RecentContext => ({
  kind: 'album',
  id: String(a.id),
  title: a.title,
  subtitle: a.artist ?? 'Album',
  cover: a.cover,
})

export const artistContext = (a: ArtistSummary): RecentContext => ({
  kind: 'artist',
  id: String(a.id),
  title: a.name,
  subtitle: 'Artist',
  cover: a.picture,
})

export const playlistContext = (p: PlaylistSummary): RecentContext => ({
  kind: 'playlist',
  id: String(p.id),
  title: p.title,
  subtitle: p.owner ? `By ${p.owner}` : 'Playlist',
  cover: p.cover,
})

export const userPlaylistContext = (p: UserPlaylist): RecentContext => ({
  kind: 'user-playlist',
  id: p.id,
  title: p.name,
  subtitle: `Playlist · ${p.tracks.length} song${p.tracks.length === 1 ? '' : 's'}`,
  cover: p.tracks.find((t) => t.cover)?.cover ?? '',
})
