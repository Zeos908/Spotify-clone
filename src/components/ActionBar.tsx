import { CircleCheck, CirclePlus, Ellipsis, ListEnd, Plus, Shuffle } from 'lucide-react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useIsSaved, useLibrary } from '../store/library'
import { showMenu, type MenuItem } from '../store/menu'
import { useContextPlaying, usePlayer } from '../store/player'
import { toast } from '../store/toast'
import type { RecentContext, Track } from '../types'
import { PlayButton } from './buttons'
import { addToPlaylistItems } from './trackMenu'

interface Props {
  ctx: RecentContext
  tracks: Track[]
  /** Show the "add to library" toggle (albums, artists, Deezer playlists). */
  saveable?: boolean
  saveLabel?: [string, string]
  extraMenu?: MenuItem[]
  children?: ReactNode
}

/** Play / shuffle / save / more row under a page header. */
export function ActionBar({ ctx, tracks, saveable, saveLabel = ['Save to Your Library', 'Remove from Your Library'], extraMenu = [], children }: Props) {
  const playing = useContextPlaying(ctx.kind, ctx.id)
  const shuffle = usePlayer((s) => s.shuffle)
  const saved = useIsSaved(ctx.kind, ctx.id)
  const navigate = useNavigate()

  const play = () => {
    const p = usePlayer.getState()
    if (p.context?.kind === ctx.kind && p.context.id === ctx.id && p.queue.length) p.toggle()
    else if (tracks.length) p.playTracks(tracks, undefined, ctx)
  }

  const menu: MenuItem[] = [
    {
      label: 'Add to queue',
      icon: <ListEnd size={16} />,
      onSelect: () => usePlayer.getState().addToQueue(tracks),
    },
    { label: 'Add to playlist', icon: <Plus size={16} />, submenu: addToPlaylistItems(tracks, navigate) },
    ...extraMenu,
  ]

  return (
    <div className="action-bar">
      <PlayButton playing={playing} onClick={play} size={56} label={playing ? `Pause ${ctx.title}` : `Play ${ctx.title}`} />
      <button
        className={`icon-button action-icon ${shuffle ? 'is-active' : ''}`}
        aria-label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
        aria-pressed={shuffle}
        title={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
        onClick={() => usePlayer.getState().toggleShuffle()}
      >
        <Shuffle size={26} />
      </button>
      {saveable && (
        <button
          className={`icon-button action-icon ${saved ? 'is-active' : ''}`}
          aria-label={saved ? saveLabel[1] : saveLabel[0]}
          title={saved ? saveLabel[1] : saveLabel[0]}
          onClick={() => {
            useLibrary.getState().toggleSaved(ctx)
            toast(saved ? 'Removed from Your Library' : 'Saved to Your Library')
          }}
        >
          {saved ? <CircleCheck size={30} /> : <CirclePlus size={30} />}
        </button>
      )}
      {tracks.length > 0 && (
        <button className="icon-button action-icon" aria-label={`More options for ${ctx.title}`} onClick={(e) => showMenu(e, menu)}>
          <Ellipsis size={28} />
        </button>
      )}
      {children}
    </div>
  )
}
