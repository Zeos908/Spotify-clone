import { Link } from 'react-router-dom'
import { getArtists, getPlaylist, getPlaylists } from '../api/deezer'
import { FEATURED_ARTISTS, HOME_SHELVES, TRENDING_PLAYLIST } from '../api/catalog'
import { PlayButton } from '../components/buttons'
import { Card, Shelf, ShelfSkeleton } from '../components/Card'
import { Cover } from '../components/Cover'
import { TrackList } from '../components/TrackList'
import { greeting } from '../lib/format'
import { useAsync } from '../lib/hooks'
import {
  artistContext,
  contextPath,
  LIKED_CONTEXT,
  LOCAL_CONTEXT,
  playContext,
  playlistContext,
  userPlaylistContext,
} from '../lib/playContext'
import { useLibrary } from '../store/library'
import { useContextPlaying } from '../store/player'
import type { RecentContext } from '../types'

export function Home() {
  const recent = useLibrary((s) => s.recent)
  const playlists = useLibrary((s) => s.playlists)
  const liked = useLibrary((s) => s.liked)
  // Featured playlists fill the quick grid until there's enough history.
  const { data: featured } = useAsync(() => getPlaylists(HOME_SHELVES[0].playlists.slice(0, 6)), [])

  const quick: RecentContext[] = [
    ...(liked.length ? [{ ...LIKED_CONTEXT, subtitle: `${liked.length} songs` }] : []),
    ...recent,
    ...playlists.map(userPlaylistContext),
    ...(featured ?? []).map(playlistContext),
    LOCAL_CONTEXT,
  ]
    .filter((c, i, all) => all.findIndex((o) => o.kind === c.kind && o.id === c.id) === i)
    .slice(0, 8)

  return (
    <div className="page home">
      <div className="home-hero">
        <h1>{greeting()}</h1>
        <div className="quick-grid">
          {quick.map((ctx) => (
            <QuickTile key={`${ctx.kind}:${ctx.id}`} ctx={ctx} />
          ))}
        </div>
      </div>

      <TrendingTracks />
      <FeaturedArtists />
      {HOME_SHELVES.map((shelf) => (
        <PlaylistShelf key={shelf.title} title={shelf.title} ids={shelf.playlists} />
      ))}
      {recent.length > 0 && (
        <Shelf title="Recently played">
          {recent.map((ctx) => (
            <Card key={`${ctx.kind}:${ctx.id}`} ctx={ctx} round={ctx.kind === 'artist'} />
          ))}
        </Shelf>
      )}
    </div>
  )
}

function QuickTile({ ctx }: { ctx: RecentContext }) {
  const playing = useContextPlaying(ctx.kind, ctx.id)
  return (
    <Link to={contextPath(ctx)} className="quick-tile">
      {ctx.kind === 'liked' ? (
        <div className="cover liked-cover">♥</div>
      ) : ctx.kind === 'local' ? (
        <div className="cover local-cover">♪</div>
      ) : (
        <Cover src={ctx.cover} round={ctx.kind === 'artist'} />
      )}
      <span className="quick-title">{ctx.title}</span>
      <PlayButton
        className={`quick-play ${playing ? 'is-visible' : ''}`}
        size={36}
        playing={playing}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          void playContext(ctx)
        }}
      />
    </Link>
  )
}

function TrendingTracks() {
  const { data } = useAsync(() => getPlaylist(TRENDING_PLAYLIST), [])
  if (!data?.tracks.length) return null
  const ctx = playlistContext(data)
  return (
    <section className="shelf">
      <div className="shelf-head">
        <h2>
          <Link to={contextPath(ctx)}>Trending in J-pop</Link>
        </h2>
        <Link className="shelf-more" to={contextPath(ctx)}>
          Show all
        </Link>
      </div>
      <div className="trending">
        <TrackList tracks={data.tracks} context={ctx} limit={8} showHeader={false} showAlbum={false} />
      </div>
    </section>
  )
}

function FeaturedArtists() {
  const { data, loading } = useAsync(() => getArtists(FEATURED_ARTISTS), [])
  if (loading && !data) return <ShelfSkeleton title="Popular J-pop artists" round />
  if (!data?.length) return null
  return (
    <Shelf title="Popular J-pop artists">
      {data.map((a) => (
        <Card key={a.id} ctx={artistContext(a)} round />
      ))}
    </Shelf>
  )
}

function PlaylistShelf({ title, ids }: { title: string; ids: number[] }) {
  const { data, loading } = useAsync(() => getPlaylists(ids), [ids.join()])
  if (loading && !data) return <ShelfSkeleton title={title} />
  if (!data?.length) return null
  return (
    <Shelf title={title}>
      {data.map((p) => (
        <Card key={p.id} ctx={playlistContext(p)} description={p.trackCount ? `${p.trackCount} songs` : undefined} />
      ))}
    </Shelf>
  )
}
