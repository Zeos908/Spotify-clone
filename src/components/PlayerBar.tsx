import {
  Ellipsis,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SquarePlay,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { formatTime } from '../lib/format'
import { showMenu } from '../store/menu'
import { useCurrentTrack, useIsPlaying, usePlayer } from '../store/player'
import { useUi } from '../store/ui'
import { LikeButton } from './buttons'
import { Cover } from './Cover'
import { Slider } from './Slider'
import { trackMenuItems } from './trackMenu'

export function PlayerBar() {
  const track = useCurrentTrack()
  const mode = usePlayer((s) => s.source.mode)
  const panel = useUi((s) => s.rightPanel)
  const navigate = useNavigate()

  return (
    <footer className={`player-bar ${track ? '' : 'is-empty'}`} aria-label="Player">
      <div className="pb-left">
        {track && (
          <>
            <button className="pb-cover" onClick={() => useUi.getState().toggleRightPanel('now')} aria-label="Show now playing">
              <Cover track={track} />
            </button>
            <div className="pb-text" onClick={() => matchMedia('(max-width: 700px)').matches && useUi.getState().setRightPanel('now')}>
              <div className="pb-title">
                {track.albumId ? <Link to={`/album/${track.albumId}`}>{track.title}</Link> : track.title}
              </div>
              <div className="pb-artist">
                {mode && <SourceTag mode={mode} />}
                {track.artistId ? <Link to={`/artist/${track.artistId}`}>{track.artist}</Link> : track.artist}
              </div>
            </div>
            <LikeButton track={track} className="pb-like" />
            <button
              className="icon-button pb-more"
              aria-label="More options"
              onClick={(e) => showMenu(e, trackMenuItems(track, navigate))}
            >
              <Ellipsis size={18} />
            </button>
          </>
        )}
      </div>

      <div className="pb-center">
        <Transport />
        <Progress />
      </div>

      <div className="pb-right">
        <button
          className={`icon-button ${panel === 'now' ? 'is-active' : ''}`}
          aria-label="Now playing view"
          title="Now playing view"
          aria-pressed={panel === 'now'}
          onClick={() => useUi.getState().toggleRightPanel('now')}
        >
          <SquarePlay size={18} />
        </button>
        <button
          className={`icon-button ${panel === 'queue' ? 'is-active' : ''}`}
          aria-label="Queue"
          title="Queue"
          aria-pressed={panel === 'queue'}
          onClick={() => useUi.getState().toggleRightPanel('queue')}
        >
          <ListMusic size={18} />
        </button>
        <Volume />
      </div>
    </footer>
  )
}

/** Shuffle / previous / play / next / repeat, shared with the mobile Now Playing view. */
export function Transport() {
  const track = useCurrentTrack()
  const playing = useIsPlaying()
  const status = usePlayer((s) => s.status)
  const p = usePlayer.getState()
  return (
    <div className="pb-controls">
      <ShuffleButton />
      <button className="icon-button" aria-label="Previous" title="Previous" disabled={!track} onClick={() => p.prev()}>
        <SkipBack size={18} fill="currentColor" />
      </button>
      <button
        className={`pb-play ${status === 'loading' ? 'is-loading' : ''}`}
        aria-label={playing ? 'Pause' : 'Play'}
        title={playing ? 'Pause' : 'Play'}
        disabled={!track}
        onClick={() => p.toggle()}
      >
        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>
      <button className="icon-button" aria-label="Next" title="Next" disabled={!track} onClick={() => p.next()}>
        <SkipForward size={18} fill="currentColor" />
      </button>
      <RepeatButton />
    </div>
  )
}

function SourceTag({ mode }: { mode: 'youtube' | 'preview' | 'local' }) {
  if (mode === 'preview')
    return (
      <span className="source-tag is-preview" title="30-second preview. Add a YouTube key in Settings for full songs.">
        Preview
      </span>
    )
  if (mode === 'local') return <span className="source-tag" title="Playing from your files">Local</span>
  return null
}

export function ShuffleButton() {
  const shuffle = usePlayer((s) => s.shuffle)
  return (
    <button
      className={`icon-button toggle ${shuffle ? 'is-active' : ''}`}
      aria-label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
      title={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
      aria-pressed={shuffle}
      onClick={() => usePlayer.getState().toggleShuffle()}
    >
      <Shuffle size={16} />
    </button>
  )
}

export function RepeatButton() {
  const repeat = usePlayer((s) => s.repeat)
  const label = repeat === 'off' ? 'Enable repeat' : repeat === 'all' ? 'Enable repeat one' : 'Disable repeat'
  return (
    <button
      className={`icon-button toggle ${repeat !== 'off' ? 'is-active' : ''}`}
      aria-label={label}
      title={label}
      onClick={() => usePlayer.getState().cycleRepeat()}
    >
      {repeat === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
    </button>
  )
}

export function Progress() {
  const position = usePlayer((s) => s.position)
  const duration = usePlayer((s) => s.duration || s.queue[s.index]?.duration || 0)
  const hasTrack = usePlayer((s) => s.index >= 0 && s.queue.length > 0)
  const [drag, setDrag] = useState<number | null>(null)
  return (
    <div className="pb-progress">
      <span className="pb-time">{formatTime(drag ?? position)}</span>
      <Slider
        label="Seek"
        value={Math.min(position, duration)}
        max={duration}
        step={0.1}
        onDrag={setDrag}
        onCommit={(v) => usePlayer.getState().seek(v)}
        className={hasTrack ? '' : 'is-disabled'}
      />
      <span className="pb-time">{formatTime(duration)}</span>
    </div>
  )
}

function Volume() {
  const volume = usePlayer((s) => s.volume)
  const muted = usePlayer((s) => s.muted)
  const Icon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2
  return (
    <div className="pb-volume">
      <button
        className="icon-button"
        aria-label={muted ? 'Unmute' : 'Mute'}
        title={muted ? 'Unmute' : 'Mute'}
        onClick={() => usePlayer.getState().toggleMute()}
      >
        <Icon size={18} />
      </button>
      <Slider label="Volume" value={muted ? 0 : volume} max={1} step={0.01} live onCommit={(v) => usePlayer.getState().setVolume(v)} />
    </div>
  )
}
