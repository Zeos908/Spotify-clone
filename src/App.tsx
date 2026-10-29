import { useEffect, useRef } from 'react'
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { MenuHost } from './components/MenuHost'
import { NowPlayingPanel } from './components/NowPlaying'
import { DropOverlay, MobileNav, Toasts } from './components/Overlays'
import { PlayerBar } from './components/PlayerBar'
import { LibraryList, Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { Album } from './pages/Album'
import { Artist } from './pages/Artist'
import { Home } from './pages/Home'
import { LikedSongs } from './pages/LikedSongs'
import { LocalFiles } from './pages/LocalFiles'
import { Playlist } from './pages/Playlist'
import { Search } from './pages/Search'
import { Settings } from './pages/Settings'
import { UserPlaylist } from './pages/UserPlaylist'
import { useLocal } from './store/local'
import { usePlayer } from './store/player'

export function App() {
  const main = useRef<HTMLElement>(null)
  const { pathname } = useLocation()
  useShortcuts()

  useEffect(() => {
    void useLocal.getState().init()
  }, [])

  // Each page starts at the top, like a fresh view.
  useEffect(() => {
    main.current?.scrollTo(0, 0)
  }, [pathname])

  return (
    <div className="app">
      <Sidebar />
      <main className="main panel" ref={main}>
        <TopBar />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/search" element={<Search />} />
          <Route path="/artist/:id" element={<Artist />} />
          <Route path="/album/:id" element={<Album />} />
          <Route path="/playlist/:id" element={<Playlist />} />
          <Route path="/my-playlist/:id" element={<UserPlaylist />} />
          <Route path="/collection/tracks" element={<LikedSongs />} />
          <Route path="/collection/local" element={<LocalFiles />} />
          <Route path="/library" element={<div className="page library-page"><LibraryList /></div>} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </main>
      <NowPlayingPanel />
      <PlayerBar />
      <MobileNav />
      <MenuHost />
      <Toasts />
      <DropOverlay />
    </div>
  )
}

/** Space: play/pause · Ctrl/⌘ + ←/→: previous/next · Ctrl/⌘ + ↑/↓: volume · Ctrl/⌘ + K: search */
function useShortcuts() {
  const navigate = useNavigate()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      const typing = el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
      const p = usePlayer.getState()
      const mod = e.ctrlKey || e.metaKey
      if (e.code === 'Space' && !typing && el.tagName !== 'BUTTON' && el.getAttribute('role') !== 'row') {
        e.preventDefault()
        p.toggle()
      } else if (mod && e.key === 'ArrowRight' && !typing) {
        e.preventDefault()
        p.next()
      } else if (mod && e.key === 'ArrowLeft' && !typing) {
        e.preventDefault()
        p.prev()
      } else if (mod && e.key === 'ArrowUp') {
        e.preventDefault()
        p.setVolume(p.volume + 0.1)
      } else if (mod && e.key === 'ArrowDown') {
        e.preventDefault()
        p.setVolume(p.volume - 0.1)
      } else if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        navigate('/search')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])
}
