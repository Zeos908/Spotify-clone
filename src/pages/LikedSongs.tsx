import { Heart } from 'lucide-react'
import { ActionBar } from '../components/ActionBar'
import { PageBody, PageHeader } from '../components/PageHeader'
import { TrackList } from '../components/TrackList'
import { plural } from '../lib/format'
import { LIKED_CONTEXT } from '../lib/playContext'
import { useLibrary } from '../store/library'

const COLOR = '#5038a0'

export function LikedSongs() {
  const liked = useLibrary((s) => s.liked)
  return (
    <div className="page page--flush">
      <PageHeader
        kind="Playlist"
        title="Liked Songs"
        color={COLOR}
        art={<div className="cover liked-cover liked-cover--big">♥</div>}
        meta={<span>{plural(liked.length, 'song')}</span>}
      />
      <PageBody color={COLOR}>
        {liked.length ? (
          <>
            <ActionBar ctx={LIKED_CONTEXT} tracks={liked} />
            <TrackList tracks={liked} context={LIKED_CONTEXT} />
          </>
        ) : (
          <div className="empty-state">
            <Heart size={48} />
            <h2>Songs you like will appear here</h2>
            <p>Save songs by tapping the heart icon.</p>
          </div>
        )}
      </PageBody>
    </div>
  )
}
