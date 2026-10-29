import { ListMusic, Pencil, Plus, Search as SearchIcon, Trash } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { search } from '../api/deezer'
import { ActionBar } from '../components/ActionBar'
import { Cover } from '../components/Cover'
import { PageBody, PageHeader } from '../components/PageHeader'
import { TrackList } from '../components/TrackList'
import { removeItem } from '../components/trackMenu'
import { formatTime, formatTotal, plural } from '../lib/format'
import { useAsync, useDebounced } from '../lib/hooks'
import { userPlaylistContext } from '../lib/playContext'
import { useLibrary } from '../store/library'
import { toast } from '../store/toast'
import type { UserPlaylist as Playlist } from '../types'

export function UserPlaylist() {
  const { id = '' } = useParams()
  const playlist = useLibrary((s) => s.playlists.find((p) => p.id === id))
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)

  if (!playlist)
    return (
      <div className="page empty-state">
        <h2>Playlist not found</h2>
        <p>It may have been deleted.</p>
      </div>
    )

  const ctx = userPlaylistContext(playlist)
  const total = playlist.tracks.reduce((s, t) => s + t.duration, 0)
  const lib = useLibrary.getState()

  return (
    <div className="page page--flush">
      <PageHeader
        kind="Playlist"
        title={playlist.name}
        image={ctx.cover}
        art={ctx.cover ? undefined : <div className="cover cover--empty"><ListMusic /></div>}
        description={playlist.description}
        onTitleClick={() => setEditing(true)}
        meta={
          <>
            <strong>You</strong>
            {playlist.tracks.length > 0 && (
              <span>
                {' '}• {plural(playlist.tracks.length, 'song')}, <span className="muted">{formatTotal(total)}</span>
              </span>
            )}
          </>
        }
      />
      <PageBody>
        <ActionBar
          ctx={ctx}
          tracks={playlist.tracks}
          extraMenu={[
            { label: 'Edit details', icon: <Pencil size={16} />, onSelect: () => setEditing(true) },
            removeItem('Delete playlist', () => {
              if (!confirm(`Delete “${playlist.name}”?`)) return
              lib.deletePlaylist(playlist.id)
              toast('Playlist deleted')
              navigate('/')
            }),
          ]}
        >
          {playlist.tracks.length === 0 && (
            <>
              <button className="icon-button action-icon" aria-label="Edit details" onClick={() => setEditing(true)}>
                <Pencil size={22} />
              </button>
              <button
                className="icon-button action-icon"
                aria-label="Delete playlist"
                onClick={() => {
                  lib.deletePlaylist(playlist.id)
                  navigate('/')
                }}
              >
                <Trash size={22} />
              </button>
            </>
          )}
        </ActionBar>
        {playlist.tracks.length > 0 && (
          <TrackList
            tracks={playlist.tracks}
            context={ctx}
            extraMenu={(_, i) => [removeItem('Remove from this playlist', () => lib.removeFromPlaylist(playlist.id, i))]}
          />
        )}
        <FindSongs playlist={playlist} />
      </PageBody>
      {editing && <EditDialog playlist={playlist} onClose={() => setEditing(false)} />}
    </div>
  )
}

/** "Let's find something for your playlist" search under the track list. */
function FindSongs({ playlist }: { playlist: Playlist }) {
  const [query, setQuery] = useState('')
  const q = useDebounced(query.trim(), 300)
  const { data, loading } = useAsync(() => (q ? search(q) : Promise.resolve(null)), [q])
  const have = new Set(playlist.tracks.map((t) => t.id))

  return (
    <section className="find-songs">
      <h2 className="section-title">Let's find something for your playlist</h2>
      <label className="search-field">
        <SearchIcon size={18} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search for songs" />
      </label>
      {q && loading && <div className="spinner small" />}
      {q && data && (
        <div className="find-results">
          {data.tracks.slice(0, 10).map((t) => (
            <div className="find-row" key={t.id}>
              <Cover track={t} className="tr-cover" />
              <div className="tr-text">
                <div className="tr-title">{t.title}</div>
                <div className="tr-sub">{t.artist}</div>
              </div>
              <span className="tr-album">{t.album}</span>
              <span className="muted">{formatTime(t.duration)}</span>
              <button
                className="pill-button outline small"
                disabled={have.has(t.id)}
                onClick={() => useLibrary.getState().addToPlaylist(playlist.id, [t])}
              >
                {have.has(t.id) ? 'Added' : (
                  <>
                    <Plus size={14} /> Add
                  </>
                )}
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function EditDialog({ playlist, onClose }: { playlist: Playlist; onClose: () => void }) {
  const [name, setName] = useState(playlist.name)
  const [description, setDescription] = useState(playlist.description)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <form
        className="dialog"
        role="dialog"
        aria-label="Edit details"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          useLibrary.getState().updatePlaylist(playlist.id, { name: name.trim() || playlist.name, description: description.trim() })
          onClose()
        }}
      >
        <h2>Edit details</h2>
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Description</span>
          <textarea value={description} maxLength={300} rows={4} onChange={(e) => setDescription(e.target.value)} placeholder="Add an optional description" />
        </label>
        <div className="dialog-actions">
          <button type="button" className="pill-button ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="pill-button">
            Save
          </button>
        </div>
      </form>
    </div>
  )
}
