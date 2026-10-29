import { Heart, Pause, Play } from 'lucide-react'
import type { MouseEvent } from 'react'
import { useIsLiked, useLibrary } from '../store/library'
import { toast } from '../store/toast'
import type { Track } from '../types'

export function PlayButton({
  playing,
  onClick,
  size = 56,
  className = '',
  label,
}: {
  playing: boolean
  onClick: (e: MouseEvent) => void
  size?: number
  className?: string
  label?: string
}) {
  return (
    <button
      className={`play-button ${className}`}
      style={{ width: size, height: size }}
      onClick={onClick}
      aria-label={label ?? (playing ? 'Pause' : 'Play')}
      title={label ?? (playing ? 'Pause' : 'Play')}
    >
      {playing ? <Pause size={size * 0.42} fill="currentColor" /> : <Play size={size * 0.42} fill="currentColor" />}
    </button>
  )
}

export function LikeButton({ track, size = 16, className = '' }: { track: Track; size?: number; className?: string }) {
  const liked = useIsLiked(track.id)
  return (
    <button
      className={`icon-button like-button ${liked ? 'is-liked' : ''} ${className}`}
      aria-label={liked ? 'Remove from Liked Songs' : 'Save to Liked Songs'}
      title={liked ? 'Remove from Liked Songs' : 'Save to Liked Songs'}
      aria-pressed={liked}
      onClick={(e) => {
        e.stopPropagation()
        useLibrary.getState().toggleLike(track)
        toast(liked ? 'Removed from Liked Songs' : 'Added to Liked Songs')
      }}
    >
      <Heart size={size} fill={liked ? 'currentColor' : 'none'} />
    </button>
  )
}

/** Animated bars shown on the playing row. */
export function Equalizer({ paused }: { paused?: boolean }) {
  return (
    <span className={`equalizer ${paused ? 'is-paused' : ''}`} aria-label="Now playing">
      <i />
      <i />
      <i />
      <i />
    </span>
  )
}
