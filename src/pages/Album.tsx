import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getAlbum } from '../api/deezer'
import { ActionBar } from '../components/ActionBar'
import { ErrorPage, LoadingPage, PageBody, PageHeader } from '../components/PageHeader'
import { TrackList } from '../components/TrackList'
import { formatTotal, plural } from '../lib/format'
import { useAsync, useDominantColor } from '../lib/hooks'
import { albumContext } from '../lib/playContext'

export function Album() {
  const id = Number(useParams().id)
  const [retry, setRetry] = useState(0)
  const { data, error, loading } = useAsync(() => getAlbum(id), [id, retry])
  const color = useDominantColor(data?.cover)

  if (loading && !data) return <LoadingPage />
  if (error || !data) return <ErrorPage onRetry={() => setRetry((r) => r + 1)} />

  const ctx = albumContext(data)
  const year = data.releaseDate?.slice(0, 4)
  return (
    <div className="page page--flush">
      <PageHeader
        kind={data.recordType === 'single' ? 'Single' : data.recordType === 'ep' ? 'EP' : 'Album'}
        title={data.title}
        image={data.coverLarge}
        color={color}
        meta={
          <>
            {data.artistId ? <Link to={`/artist/${data.artistId}`}>{data.artist}</Link> : data.artist}
            {year && <span> • {year}</span>}
            <span> • {plural(data.tracks.length, 'song')}, </span>
            <span className="muted">{formatTotal(data.duration)}</span>
          </>
        }
      />
      <PageBody color={color}>
        <ActionBar ctx={ctx} tracks={data.tracks} saveable />
        <TrackList tracks={data.tracks} context={ctx} showAlbum={false} showCover={false} />
        {data.label && (
          <p className="copyright">
            {data.releaseDate && <span>{new Date(data.releaseDate).toLocaleDateString('en-US', { dateStyle: 'long' })}<br /></span>}
            © {data.label}
          </p>
        )}
      </PageBody>
    </div>
  )
}
