import { House, Library, Search, Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useLocal } from '../store/local'
import { useToasts } from '../store/toast'

export function Toasts() {
  const toasts = useToasts((s) => s.toasts)
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast" onClick={() => useToasts.getState().dismiss(t.id)}>
          {t.message}
        </div>
      ))}
    </div>
  )
}

/** Drop audio files anywhere to add them to Local Files. */
export function DropOverlay() {
  const [active, setActive] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth++
      setActive(true)
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (!depth) setActive(false)
    }
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setActive(false)
      const files = Array.from(e.dataTransfer?.files ?? [])
      if (files.length) {
        void useLocal.getState().add(files)
        navigate('/collection/local')
      }
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [navigate])

  if (!active) return null
  return (
    <div className="drop-overlay">
      <Upload size={48} />
      <p>Drop to add to Local Files</p>
    </div>
  )
}

export function MobileNav() {
  return (
    <nav className="mobile-nav" aria-label="Main">
      <NavLink to="/" end>
        <House size={22} />
        <span>Home</span>
      </NavLink>
      <NavLink to="/search">
        <Search size={22} />
        <span>Search</span>
      </NavLink>
      <NavLink to="/library">
        <Library size={22} />
        <span>Your Library</span>
      </NavLink>
    </nav>
  )
}
