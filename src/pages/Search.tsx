import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { BROWSE_TILES } from '../api/catalog'
import { search } from '../api/deezer'
import { PlayButton } from '../components/buttons'
import { Card, Shelf } from '../components/Card'
import { Cover } from '../components/Cover'
import { ErrorPage, LoadingPage } from '../components/PageHeader'
import { TrackList } from '../components/TrackList'
import { useAsync, useDebounced } from '../lib/hooks'
import { albumContext, artistContext, playContext, playlistContext } from '../lib/playContext'
import { useContextPlaying, usePlayer } from '../store/player'
import type { RecentContext, SearchResults } from '../types'

const TABS = ['All', 'Songs', 'Artists', 'Albums', 'Playlists'] as const
type Tab = (typeof TABS)[number]

export function Search() {
  const [params] = useSearchParams()
  const query = useDebounced((params.get('q') ?? '').trim(), 300)
  return query ? <Results key={query} query={query} /> : <Browse />
}

function Browse() {
  const navigate = useNavigate()
  return (
    <div className="page">
      <h2 className="section-title">Browse all</h2>
      <div className="browse-grid">
        {BROWSE_TILES.map((tile) => (
          <button
            key={tile.title}
            className="browse-tile"
            style={{ background: tile.color }}
            onClick={() =>
              navigate(tile.playlist ? `/playlist/${tile.playlist}` : `/search?q=${encodeURIComponent(tile.search ?? '')}`)
            }
          >
            <span>{tile.title}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function Results({ query }: { query: string }) {
  const [tab, setTab] = useState<Tab>('All')
  const [retry, setRetry] = useState(0)
  const { data, error, loading } = useAsync(() => search(query), [query, retry])

  return (
    <div className="page">
      <div className="chips" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`chip ${tab === t ? 'is-active' : ''}`} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      {loading && !data ? (
        <LoadingPage />
      ) : error ? (
        <ErrorPage onRetry={() => setRetry((r) => r + 1)} />
      ) : data && isEmpty(data) ? (
        <div className="empty-state">
          <h2>No results found for “{query}”</h2>
          <p>Check the spelling, or try fewer or different keywords. Japanese and romaji both work.</p>
        </div>
      ) : data ? (
        <ResultsBody data={data} tab={tab} query={query} onTab={setTab} />
      ) : null}
    </div>
  )
}

const isEmpty = (r: SearchResults) => !r.tracks.length && !r.artists.length && !r.albums.length && !r.playlists.length

function ResultsBody({ data, tab, query, onTab }: { data: SearchResults; tab: Tab; query: string; onTab: (t: Tab) => void }) {
  // Songs from search results don't belong to a page you can go back to.
  const ctx = null
  if (tab === 'Songs') return <TrackList tracks={data.tracks} context={ctx} />
  if (tab === 'Artists') return <Grid items={data.artists.map(artistContext)} round />
  if (tab === 'Albums') return <Grid items={data.albums.map(albumContext)} />
  if (tab === 'Playlists') return <Grid items={data.playlists.map(playlistContext)} />

  return (
    <>
      <div className="search-top">
        <TopResult data={data} query={query} />
        {data.tracks.length > 0 && (
          <section className="search-songs">
            <h2 className="section-title">
              <button className="link-button" onClick={() => onTab('Songs')}>
                Songs
              </button>
            </h2>
            <TrackList tracks={data.tracks} context={ctx} limit={4} showHeader={false} showAlbum={false} />
          </section>
        )}
      </div>
      {data.artists.length > 0 && (
        <Shelf title="Artists">
          {data.artists.map((a) => (
            <Card key={a.id} ctx={artistContext(a)} round />
          ))}
        </Shelf>
      )}
      {data.albums.length > 0 && (
        <Shelf title="Albums">
          {data.albums.map((a) => (
            <Card key={a.id} ctx={albumContext(a)} description={a.artist} />
          ))}
        </Shelf>
      )}
      {data.playlists.length > 0 && (
        <Shelf title="Playlists">
          {data.playlists.map((p) => (
            <Card key={p.id} ctx={playlistContext(p)} />
          ))}
        </Shelf>
      )}
    </>
  )
}

function Grid({ items, round }: { items: RecentContext[]; round?: boolean }) {
  if (!items.length) return <p className="muted">Nothing here.</p>
  return (
    <div className="card-grid">
      {items.map((c) => (
        <Card key={c.id} ctx={c} round={round} />
      ))}
    </div>
  )
}

/** An artist whose name matches the query wins; otherwise the first song. */
function TopResult({ data, query }: { data: SearchResults; query: string }) {
  const q = query.toLowerCase()
  const artist = data.artists.find((a) => a.name.toLowerCase() === q) ?? (data.tracks.length ? undefined : data.artists[0])
  const track = data.tracks[0]
  const ctx = artist ? artistContext(artist) : null
  const ctxPlaying = useContextPlaying(ctx?.kind ?? 'artist', ctx?.id ?? '')
  const trackPlaying = usePlayer((s) => !!track && s.queue[s.index]?.id === track.id && (s.status === 'playing' || s.status === 'loading'))

  if (!artist && !track) return null
  const playing = artist ? ctxPlaying : trackPlaying
  return (
    <section className="top-result-wrap">
      <h2 className="section-title">Top result</h2>
      <Link className="top-result" to={artist ? `/artist/${artist.id}` : track.albumId ? `/album/${track.albumId}` : '#'}>
        {artist ? <Cover src={artist.picture} round className="top-result-art" /> : <Cover track={track} className="top-result-art" />}
        <div className="top-result-title">{artist ? artist.name : track.title}</div>
        <div className="top-result-sub">
          {artist ? (
            <span className="tag">Artist</span>
          ) : (
            <>
              <span className="tag">Song</span> {track.artist}
            </>
          )}
        </div>
        <PlayButton
          className={`top-result-play ${playing ? 'is-visible' : ''}`}
          playing={playing}
          size={48}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            if (artist) void playContext(artistContext(artist))
            else if (trackPlaying) usePlayer.getState().toggle()
            else usePlayer.getState().playTracks(data.tracks, 0, null)
          }}
        />
      </Link>
    </section>
  )
}
