import { ChevronDown, Ellipsis, Maximize2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { formatTime } from '../lib/format'
import { contextPath } from '../lib/playContext'
import { engine } from '../player/engine'
import { showMenu } from '../store/menu'
import { useCurrentTrack, usePlayer } from '../store/player'
import { fullSongsEnabled, useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import type { Track } from '../types'
import { Equalizer, LikeButton } from './buttons'
import { Cover } from './Cover'
import { Progress, Transport } from './PlayerBar'
import { removeItem, trackMenuItems } from './trackMenu'

/**
 * Right-hand panel: Now Playing details or the queue. It's always mounted
 * because it hosts the YouTube iframe, which YouTube's terms require to stay
 * visible (≥200×200) while it plays; with the panel closed the video floats
 * as a mini player instead.
 */
export function NowPlayingPanel() {
  const panel = useUi((s) => s.rightPanel)
  const mode = usePlayer((s) => s.source.mode)
  const host = useRef<HTMLDivElement>(null)
  const youtube = mode === 'youtube'

  useEffect(() => {
    if (host.current) engine.attachVideoHost(host.current)
  }, [])

  const close = () => useUi.getState().setRightPanel(null)

  return (
    <aside className={`right-panel ${panel ? 'is-open' : 'is-closed'}`} aria-label={panel === 'queue' ? 'Queue' : 'Now playing'}>
      {panel && (
        <div className="panel-head">
          <button className="icon-button panel-collapse" aria-label="Close" onClick={close}>
            <ChevronDown size={22} />
          </button>
          <div className="panel-tabs" role="tablist">
            <button role="tab" aria-selected={panel === 'now'} className={panel === 'now' ? 'is-active' : ''} onClick={() => useUi.getState().setRightPanel('now')}>
              Now playing
            </button>
            <button role="tab" aria-selected={panel === 'queue'} className={panel === 'queue' ? 'is-active' : ''} onClick={() => useUi.getState().setRightPanel('queue')}>
              Queue
            </button>
          </div>
          <button className="icon-button panel-close" aria-label="Close panel" onClick={close}>
            <X size={18} />
          </button>
        </div>
      )}

      <div className={`video-box ${youtube ? 'is-active' : ''} ${youtube && !panel ? 'is-floating' : ''}`}>
        {youtube && !panel && (
          <div className="video-float-bar">
            <span>Now playing</span>
            <button className="icon-button" aria-label="Open now playing view" onClick={() => useUi.getState().setRightPanel('now')}>
              <Maximize2 size={14} />
            </button>
          </div>
        )}
        <div className="yt-host" ref={host} />
      </div>

      {panel === 'now' && <NowPlayingDetails />}
      {panel === 'queue' && <QueueView />}
    </aside>
  )
}

function NowPlayingDetails() {
  const track = useCurrentTrack()
  const context = usePlayer((s) => s.context)
  const source = usePlayer((s) => s.source)
  const next = usePlayer((s) => s.queue[s.index + 1] as Track | undefined)
  const navigate = useNavigate()

  if (!track)
    return (
      <div className="panel-body panel-empty">
        <p>Pick something to play.</p>
        <Link to="/search" className="pill-button outline small">
          Search J-pop
        </Link>
      </div>
    )

  return (
    <div className="panel-body">
      {context && (
        <Link to={contextPath(context)} className="playing-from">
          Playing from <strong>{context.title}</strong>
        </Link>
      )}
      {source.mode !== 'youtube' && <Cover track={track} large className="np-art" />}
      <div className="np-title-row">
        <div className="np-text">
          <h2 className="np-title">
            {track.albumId ? <Link to={`/album/${track.albumId}`}>{track.title}</Link> : track.title}
          </h2>
          <div className="np-artist">
            {track.artistId ? <Link to={`/artist/${track.artistId}`}>{track.artist}</Link> : track.artist}
          </div>
        </div>
        <LikeButton track={track} size={22} />
        <button className="icon-button" aria-label="More options" onClick={(e) => showMenu(e, trackMenuItems(track, navigate))}>
          <Ellipsis size={20} />
        </button>
      </div>

      <div className="np-controls">
        <Progress />
        <Transport />
      </div>

      <SourceCard />

      {next && (
        <section className="np-card">
          <div className="np-card-head">
            <h3>Next in queue</h3>
            <button className="link-button" onClick={() => useUi.getState().setRightPanel('queue')}>
              Open queue
            </button>
          </div>
          <QueueRow track={next} index={usePlayer.getState().index + 1} />
        </section>
      )}
    </div>
  )
}

/** Explains where the audio is coming from and lets you fix a wrong YouTube match. */
function SourceCard() {
  const source = usePlayer((s) => s.source)
  const fullSongs = useSettings(fullSongsEnabled)
  const [open, setOpen] = useState(false)

  if (source.mode === 'local')
    return (
      <section className="np-card">
        <h3>From your files</h3>
        <p className="muted">Playing the full song from Local Files.</p>
      </section>
    )

  if (source.mode === 'youtube' && source.video)
    return (
      <section className="np-card">
        <h3>Full song via YouTube</h3>
        <a className="np-video" href={`https://www.youtube.com/watch?v=${source.video.videoId}`} target="_blank" rel="noreferrer">
          {source.video.title}
        </a>
        <div className="muted small">{source.video.channel}</div>
        {source.candidates.length > 1 && (
          <>
            <button className="link-button" onClick={() => setOpen((o) => !o)}>
              {open ? 'Hide other matches' : 'Wrong song? Pick another video'}
            </button>
            {open && (
              <ul className="candidates">
                {source.candidates.map((c) => (
                  <li key={c.videoId}>
                    <button
                      className={`candidate ${c.videoId === source.video?.videoId ? 'is-current' : ''}`}
                      onClick={() => {
                        usePlayer.getState().selectVideo(c.videoId)
                        setOpen(false)
                      }}
                    >
                      <img src={c.thumbnail} alt="" loading="lazy" />
                      <span className="candidate-text">
                        <span className="candidate-title">{c.title}</span>
                        <span className="muted small">
                          {c.channel} · {formatTime(c.duration)}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    )

  if (source.mode === 'preview')
    return (
      <section className="np-card">
        <h3>30-second preview</h3>
        <p className="muted">
          {source.notice
            ? `${source.notice}, so this is Deezer's preview clip.`
            : fullSongs
              ? "This is Deezer's preview clip."
              : 'Add a free YouTube API key to hear whole songs.'}
        </p>
        {!fullSongs && (
          <Link to="/settings" className="pill-button small">
            Get full songs
          </Link>
        )}
      </section>
    )

  return null
}

function QueueView() {
  const queue = usePlayer((s) => s.queue)
  const index = usePlayer((s) => s.index)
  const context = usePlayer((s) => s.context)
  const current = queue[index]
  const upcoming = queue.slice(index + 1, index + 101)

  return (
    <div className="panel-body queue">
      {!current ? (
        <div className="panel-empty">
          <p>Your queue is empty.</p>
        </div>
      ) : (
        <>
          <h3>Now playing</h3>
          <QueueRow track={current} index={index} current />
          {upcoming.length > 0 && (
            <>
              <h3>Next{context ? ` from: ${context.title}` : ''}</h3>
              {upcoming.map((t, i) => (
                <QueueRow key={`${t.id}-${index + 1 + i}`} track={t} index={index + 1 + i} removable />
              ))}
              {queue.length - index - 1 > upcoming.length && (
                <p className="muted small">+ {queue.length - index - 1 - upcoming.length} more</p>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}

function QueueRow({ track, index, current, removable }: { track: Track; index: number; current?: boolean; removable?: boolean }) {
  const playing = usePlayer((s) => current && (s.status === 'playing' || s.status === 'loading'))
  const navigate = useNavigate()
  return (
    <div
      className={`queue-row ${current ? 'is-current' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => !current && usePlayer.getState().jumpTo(index)}
      onKeyDown={(e) => e.key === 'Enter' && !current && usePlayer.getState().jumpTo(index)}
      onContextMenu={(e) =>
        showMenu(
          e,
          trackMenuItems(track, navigate, removable ? [removeItem('Remove from queue', () => usePlayer.getState().removeFromQueue(index))] : []),
        )
      }
    >
      <Cover track={track} className="tr-cover" />
      <div className="tr-text">
        <div className="tr-title">{track.title}</div>
        <div className="tr-sub">{track.artist}</div>
      </div>
      {playing && <Equalizer />}
      {removable && (
        <button
          className="icon-button queue-remove"
          aria-label={`Remove ${track.title} from queue`}
          onClick={(e) => {
            e.stopPropagation()
            usePlayer.getState().removeFromQueue(index)
          }}
        >
          <X size={16} />
        </button>
      )}
    </div>
  )
}
