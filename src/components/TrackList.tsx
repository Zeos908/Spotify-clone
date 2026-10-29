import { Clock3, Ellipsis, Play } from 'lucide-react'
import { memo, type MouseEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { formatTime } from '../lib/format'
import { useMediaQuery } from '../lib/hooks'
import { showMenu, type MenuItem } from '../store/menu'
import { usePlayer } from '../store/player'
import type { RecentContext, Track } from '../types'
import { Equalizer, LikeButton } from './buttons'
import { Cover } from './Cover'
import { trackMenuItems } from './trackMenu'

interface Props {
  tracks: Track[]
  context: RecentContext | null
  showAlbum?: boolean
  showCover?: boolean
  showArtist?: boolean
  showHeader?: boolean
  /** Extra menu rows per track, e.g. "Remove from this playlist". */
  extraMenu?: (track: Track, index: number) => MenuItem[]
  /** Only show the first `limit` tracks (playback still uses the full list). */
  limit?: number
}

export function TrackList({
  tracks,
  context,
  showAlbum = true,
  showCover = true,
  showArtist = true,
  showHeader = true,
  extraMenu,
  limit,
}: Props) {
  const currentId = usePlayer((s) => s.queue[s.index]?.id)
  const status = usePlayer((s) => s.status)
  const touch = useMediaQuery('(pointer: coarse)')
  const navigate = useNavigate()
  const visible = limit ? tracks.slice(0, limit) : tracks

  const play = (index: number) => {
    const player = usePlayer.getState()
    if (tracks[index].id === currentId && player.context?.id === context?.id) player.toggle()
    else player.playTracks(tracks, index, context)
  }

  return (
    <div className={`tracklist ${showAlbum ? 'tracklist--album' : ''}`} role="grid" aria-rowcount={tracks.length}>
      {showHeader && (
        <div className="tracklist-head" role="row">
          <span className="tr-index">#</span>
          <span>Title</span>
          {showAlbum && <span className="tr-album">Album</span>}
          <span />
          <span className="tr-duration">
            <Clock3 size={16} aria-label="Duration" />
          </span>
          <span />
        </div>
      )}
      {visible.map((track, i) => (
        <TrackRow
          key={`${track.id}-${i}`}
          track={track}
          index={i}
          current={track.id === currentId}
          playing={track.id === currentId && (status === 'playing' || status === 'loading')}
          showAlbum={showAlbum}
          showCover={showCover}
          showArtist={showArtist}
          touch={touch}
          onPlay={play}
          onMenu={(e) => showMenu(e, trackMenuItems(track, navigate, extraMenu?.(track, i)))}
        />
      ))}
    </div>
  )
}

interface RowProps {
  track: Track
  index: number
  current: boolean
  playing: boolean
  showAlbum: boolean
  showCover: boolean
  showArtist: boolean
  touch: boolean
  onPlay: (index: number) => void
  onMenu: (e: MouseEvent) => void
}

const TrackRow = memo(function TrackRow({
  track,
  index,
  current,
  playing,
  showAlbum,
  showCover,
  showArtist,
  touch,
  onPlay,
  onMenu,
}: RowProps) {
  return (
    <div
      className={`track-row ${current ? 'is-current' : ''}`}
      role="row"
      tabIndex={0}
      onDoubleClick={() => onPlay(index)}
      onClick={() => touch && onPlay(index)}
      onKeyDown={(e) => e.key === 'Enter' && onPlay(index)}
      onContextMenu={onMenu}
    >
      <div className="tr-index">
        {playing ? <Equalizer /> : <span className="tr-num">{index + 1}</span>}
        <button
          className="tr-play"
          aria-label={`Play ${track.title}`}
          onClick={(e) => {
            e.stopPropagation()
            onPlay(index)
          }}
        >
          <Play size={14} fill="currentColor" />
        </button>
      </div>
      <div className="tr-main">
        {showCover && <Cover track={track} className="tr-cover" />}
        <div className="tr-text">
          <div className="tr-title">{track.title}</div>
          {showArtist && (
            <div className="tr-sub">
              {track.explicit && <span className="explicit">E</span>}
              {track.artistId ? (
                <Link to={`/artist/${track.artistId}`} onClick={(e) => e.stopPropagation()}>
                  {track.artist}
                </Link>
              ) : (
                <span>{track.artist}</span>
              )}
            </div>
          )}
        </div>
      </div>
      {showAlbum && (
        <div className="tr-album">
          {track.albumId ? (
            <Link to={`/album/${track.albumId}`} onClick={(e) => e.stopPropagation()}>
              {track.album}
            </Link>
          ) : (
            <span>{track.album}</span>
          )}
        </div>
      )}
      <div className="tr-like">
        <LikeButton track={track} />
      </div>
      <div className="tr-duration">{formatTime(track.duration)}</div>
      <div className="tr-more">
        <button className="icon-button" aria-label={`More options for ${track.title}`} onClick={onMenu}>
          <Ellipsis size={18} />
        </button>
      </div>
    </div>
  )
})
