import { House, Library, ListMusic, Plus, Search, Settings } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { contextPath, LIKED_CONTEXT, LOCAL_CONTEXT, userPlaylistContext } from '../lib/playContext'
import { useLibrary } from '../store/library'
import { useLocal } from '../store/local'
import { showMenu } from '../store/menu'
import { useContextPlaying } from '../store/player'
import type { RecentContext } from '../types'
import { Equalizer } from './buttons'
import { Cover } from './Cover'
import { removeItem } from './trackMenu'

export function Sidebar() {
  return (
    <nav className="sidebar" aria-label="Main">
      <div className="sidebar-top panel">
        <Link to="/" className="brand" aria-label="Oto home">
          <img src="./favicon.svg" alt="" width={28} height={28} />
          <span>Oto</span>
        </Link>
        <NavLink to="/" end className="nav-link">
          <House size={24} /> <span>Home</span>
        </NavLink>
        <NavLink to="/search" className="nav-link">
          <Search size={24} /> <span>Search</span>
        </NavLink>
      </div>
      <div className="sidebar-library panel">
        <LibraryList />
      </div>
    </nav>
  )
}

const FILTERS = [
  ['all', 'All'],
  ['playlist', 'Playlists'],
  ['artist', 'Artists'],
  ['album', 'Albums'],
] as const
type Filter = (typeof FILTERS)[number][0]

/** "Your Library": liked songs, local files, playlists and saved items. */
export function LibraryList() {
  const liked = useLibrary((s) => s.liked.length)
  const playlists = useLibrary((s) => s.playlists)
  const saved = useLibrary((s) => s.saved)
  const localCount = useLocal((s) => s.items.length)
  const navigate = useNavigate()
  const [filter, setFilter] = useState<Filter>('all')

  const items: RecentContext[] = [
    { ...LIKED_CONTEXT, subtitle: `Playlist • ${liked} song${liked === 1 ? '' : 's'}` },
    { ...LOCAL_CONTEXT, subtitle: `Your files • ${localCount} song${localCount === 1 ? '' : 's'}` },
    ...playlists.map(userPlaylistContext),
    ...saved.map((s) => ({ ...s, subtitle: s.kind === 'artist' ? 'Artist' : s.kind === 'album' ? `Album • ${s.subtitle}` : `Playlist • ${s.subtitle.replace(/^By /, '')}` })),
  ].filter((c) => {
    if (filter === 'all') return true
    if (filter === 'playlist') return ['playlist', 'user-playlist', 'liked', 'local'].includes(c.kind)
    return c.kind === filter
  })

  return (
    <>
      <div className="library-head">
        <Link to="/library" className="library-title">
          <Library size={24} /> <span>Your Library</span>
        </Link>
        <button
          className="icon-button create-button"
          aria-label="Create playlist"
          title="Create playlist"
          onClick={() => navigate(`/my-playlist/${useLibrary.getState().createPlaylist()}`)}
        >
          <Plus size={18} /> <span>Create</span>
        </button>
      </div>
      <div className="chips library-chips">
        {FILTERS.map(([key, label]) => (
          <button key={key} className={`chip ${filter === key ? 'is-active' : ''}`} onClick={() => setFilter(filter === key ? 'all' : key)}>
            {label}
          </button>
        ))}
      </div>
      <ul className="library-list">
        {items.map((ctx) => (
          <LibraryItem
            key={`${ctx.kind}:${ctx.id}`}
            ctx={ctx}
            onMenu={
              ctx.kind === 'user-playlist'
                ? (e) =>
                    showMenu(e, [
                      removeItem('Delete playlist', () => {
                        if (confirm(`Delete “${ctx.title}”?`)) useLibrary.getState().deletePlaylist(ctx.id)
                      }),
                    ])
                : ctx.kind === 'liked' || ctx.kind === 'local'
                  ? undefined
                  : (e) => showMenu(e, [removeItem('Remove from Your Library', () => useLibrary.getState().toggleSaved(ctx))])
            }
          />
        ))}
      </ul>
      <NavLink to="/settings" className="nav-link settings-link">
        <Settings size={18} /> <span>Settings</span>
      </NavLink>
    </>
  )
}

function LibraryItem({ ctx, onMenu }: { ctx: RecentContext; onMenu?: (e: MouseEvent) => void }) {
  const playing = useContextPlaying(ctx.kind, ctx.id)
  const path = contextPath(ctx)
  const active = useLocation().pathname === path
  return (
    <li>
      <Link to={path} className={`library-item ${active ? 'is-active' : ''}`} onContextMenu={onMenu}>
        {ctx.kind === 'liked' ? (
          <div className="cover liked-cover">♥</div>
        ) : ctx.kind === 'local' ? (
          <div className="cover local-cover">♪</div>
        ) : ctx.cover ? (
          <Cover src={ctx.cover} round={ctx.kind === 'artist'} />
        ) : (
          <div className="cover cover--empty">
            <ListMusic size={20} />
          </div>
        )}
        <div className="library-text">
          <div className={`library-name ${playing ? 'is-playing' : ''}`}>{ctx.title}</div>
          <div className="library-sub">{ctx.subtitle}</div>
        </div>
        {playing && <Equalizer />}
      </Link>
    </li>
  )
}
