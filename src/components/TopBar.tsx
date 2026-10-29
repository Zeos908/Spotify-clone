import { ChevronLeft, ChevronRight, Search, Settings, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { fullSongsEnabled, useSettings } from '../store/settings'

export function TopBar() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const fullSongs = useSettings(fullSongsEnabled)
  const onSearch = pathname === '/search'

  return (
    <div className="topbar">
      <div className="topbar-nav">
        <button className="round-button" aria-label="Go back" onClick={() => navigate(-1)}>
          <ChevronLeft size={20} />
        </button>
        <button className="round-button" aria-label="Go forward" onClick={() => navigate(1)}>
          <ChevronRight size={20} />
        </button>
      </div>
      {onSearch ? (
        <SearchBox />
      ) : (
        <button className="search-trigger" onClick={() => navigate('/search')}>
          <Search size={18} /> <span>What do you want to play?</span>
        </button>
      )}
      <div className="topbar-right">
        {!fullSongs && (
          <Link to="/settings" className="pill-button small outline previews-badge" title="Set up full-length songs">
            Previews only · Get full songs
          </Link>
        )}
        <Link to="/settings" className="round-button" aria-label="Settings">
          <Settings size={18} />
        </Link>
      </div>
    </div>
  )
}

function SearchBox() {
  const [params, setParams] = useSearchParams()
  const input = useRef<HTMLInputElement>(null)
  const value = params.get('q') ?? ''

  useEffect(() => input.current?.focus(), [])

  return (
    <label className="search-field topbar-search">
      <Search size={18} />
      <input
        ref={input}
        value={value}
        onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })}
        placeholder="What do you want to play?"
        aria-label="Search"
      />
      {value && (
        <button className="icon-button" aria-label="Clear search" onClick={() => setParams({}, { replace: true })}>
          <X size={18} />
        </button>
      )}
    </label>
  )
}
