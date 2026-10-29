import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { getPlaylist } from '../api/deezer'
import { ActionBar } from '../components/ActionBar'
import { ErrorPage, LoadingPage, PageBody, PageHeader } from '../components/PageHeader'
import { TrackList } from '../components/TrackList'
import { formatCount, formatTotal, plural } from '../lib/format'
import { useAsync, useDominantColor } from '../lib/hooks'
import { playlistContext } from '../lib/playContext'

export function Playlist() {
  const id = Number(useParams().id)
  const [retry, setRetry] = useState(0)
  const { data, error, loading } = useAsync(() => getPlaylist(id), [id, retry])
  const color = useDominantColor(data?.cover)

  if (loading && !data) return <LoadingPage />
  if (error || !data) return <ErrorPage onRetry={() => setRetry((r) => r + 1)} />

  const ctx = playlistContext(data)
  return (
    <div className="page page--flush">
      <PageHeader
        kind="Playlist"
        title={data.title}
        image={data.coverLarge}
        color={color}
        description={data.description}
        meta={
          <>
            {data.owner && <strong>{data.owner}</strong>}
            {!!data.fans && <span> • {formatCount(data.fans)} saves</span>}
            <span> • {plural(data.tracks.length, 'song')}, </span>
            <span className="muted">about {formatTotal(data.duration)}</span>
          </>
        }
      />
      <PageBody color={color}>
        <ActionBar ctx={ctx} tracks={data.tracks} saveable />
        <TrackList tracks={data.tracks} context={ctx} />
      </PageBody>
    </div>
  )
}
