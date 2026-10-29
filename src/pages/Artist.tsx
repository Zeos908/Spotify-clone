import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { getArtistDetail } from '../api/deezer'
import { ActionBar } from '../components/ActionBar'
import { Card, Shelf } from '../components/Card'
import { ErrorPage, LoadingPage, PageBody } from '../components/PageHeader'
import { TrackList } from '../components/TrackList'
import { formatCount } from '../lib/format'
import { useAsync, useDominantColor } from '../lib/hooks'
import { albumContext, artistContext, playlistContext } from '../lib/playContext'
import type { AlbumSummary } from '../types'

const FILTERS = [
  ['all', 'All'],
  ['album', 'Albums'],
  ['single', 'Singles and EPs'],
] as const

export function Artist() {
  const id = Number(useParams().id)
  const [retry, setRetry] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all')
  const { data, error, loading } = useAsync(() => getArtistDetail(id), [id, retry])
  const color = useDominantColor(data?.picture)

  if (loading && !data) return <LoadingPage />
  if (error || !data) return <ErrorPage onRetry={() => setRetry((r) => r + 1)} />

  const ctx = artistContext(data)
  const discography = data.albumList.filter((a: AlbumSummary) =>
    filter === 'all' ? true : filter === 'album' ? a.recordType === 'album' : a.recordType !== 'album',
  )

  return (
    <div className="page page--flush">
      <header className="artist-hero" style={{ ['--header-color' as string]: color }}>
        <div className="artist-hero-bg" style={{ backgroundImage: `url(${data.pictureLarge})` }} />
        <div className="artist-hero-text">
          <span className="verified">Artist</span>
          <h1 className={`page-title ${data.name.length > 18 ? 'is-medium' : ''}`}>{data.name}</h1>
          <div className="page-meta">{formatCount(data.fans)} fans on Deezer</div>
        </div>
      </header>
      <PageBody color={color}>
        <ActionBar ctx={ctx} tracks={data.top} saveable saveLabel={['Follow', 'Unfollow']} />
        {data.top.length > 0 && (
          <section className="artist-popular">
            <h2 className="section-title">Popular</h2>
            <TrackList tracks={data.top} context={ctx} showAlbum={false} showHeader={false} limit={expanded ? 10 : 5} />
            {data.top.length > 5 && (
              <button className="link-button see-more" onClick={() => setExpanded((e) => !e)}>
                {expanded ? 'Show less' : 'See more'}
              </button>
            )}
          </section>
        )}

        {data.albumList.length > 0 && (
          <section className="shelf">
            <div className="shelf-head">
              <h2>Discography</h2>
            </div>
            <div className="chips">
              {FILTERS.map(([key, label]) => (
                <button key={key} className={`chip ${filter === key ? 'is-active' : ''}`} onClick={() => setFilter(key)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="shelf-row">
              {discography.map((a) => (
                <Card
                  key={a.id}
                  ctx={albumContext(a)}
                  description={`${a.releaseDate?.slice(0, 4) ?? ''} • ${a.recordType === 'album' ? 'Album' : a.recordType === 'ep' ? 'EP' : 'Single'}`}
                />
              ))}
            </div>
          </section>
        )}

        {data.playlists.length > 0 && (
          <Shelf title={`Featuring ${data.name}`}>
            {data.playlists.map((p) => (
              <Card key={p.id} ctx={playlistContext(p)} />
            ))}
          </Shelf>
        )}

        {data.related.length > 0 && (
          <Shelf title="Fans also like">
            {data.related.map((a) => (
              <Card key={a.id} ctx={artistContext(a)} round />
            ))}
          </Shelf>
        )}
      </PageBody>
    </div>
  )
}
