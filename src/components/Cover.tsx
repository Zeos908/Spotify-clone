import { Music } from 'lucide-react'
import { useState } from 'react'
import { useLocal } from '../store/local'
import type { Track } from '../types'

interface Props {
  track?: Track
  src?: string
  large?: boolean
  round?: boolean
  className?: string
  alt?: string
}

/** Artwork with a placeholder for missing/broken images and local-file art. */
export function Cover({ track, src, large, round, className = '', alt = '' }: Props) {
  const localCover = useLocal((s) => (track?.source === 'local' ? s.covers[track.id] : undefined))
  const url = src || (track && ((large ? track.coverLarge : track.cover) || localCover)) || ''
  return <CoverImage key={url} url={url} round={round} className={className} alt={alt} />
}

function CoverImage({ url, round, className, alt }: { url: string; round?: boolean; className: string; alt: string }) {
  const [failed, setFailed] = useState(false)
  const cls = `cover ${round ? 'cover--round' : ''} ${className}`
  if (!url || failed)
    return (
      <div className={`${cls} cover--empty`} aria-hidden>
        <Music />
      </div>
    )
  return <img className={cls} src={url} alt={alt} loading="lazy" draggable={false} onError={() => setFailed(true)} />
}
